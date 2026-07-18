import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { getCryptoBenchmarks } from '../common/benchmarks';

// 7-day orphan-reap safety TTL, mirroring the stock cache contract
// (`stock-price-cache.ts`): NOT a freshness gate — freshness is the cached
// `updatedAt`, governed by the refresh interval. A held asset is rewritten
// every 5-min tick so it effectively never expires; the TTL only auto-reaps
// keys for assets nobody holds anymore. The long TTL is what lets the
// last-known real price survive backend downtime (laptop sleep, redeploys)
// instead of expiring into a gap the dashboard renders as `--`/missing until
// the next tick succeeds.
const REDIS_PRICE_TTL = 7 * 24 * 60 * 60;
const REDIS_PREFIX = 'price:';
const REFRESH_INTERVAL_MS = 300_000; // 5 minutes
// Deferred first run: let the app finish booting (bind the port) before the
// initial refresh — same pattern as BackfillService / StockAssetBackfillService.
const FIRST_RUN_DELAY_MS = 30_000;
// Self-heal failure cooldown (see primeBackoffUntilMs). Roughly a CoinGecko
// keyless 429 window; the read path re-fires at most once per minute while
// the provider stays down.
const PRIME_FAILURE_COOLDOWN_MS = 60_000;

@Injectable()
export class CryptoRefreshService implements OnModuleInit {
  private readonly logger = new Logger(CryptoRefreshService.name);
  private isProcessing = false;
  // Per-asset in-flight prime coalescing (see primeCacheForAssets).
  private readonly inFlightPrime = new Map<string, Promise<void>>();
  // After a failed prime, suppress further self-heal fetches until this
  // instant. CoinGecko 429s are per-IP quota, not per-asset, so one global
  // cooldown is correct: during a rate-limit storm every read-path re-fire is
  // doomed AND eats the same quota the 5-min cron needs to recover — backing
  // off shortens the storm instead of prolonging it. NOT a hard rate limiter
  // (there is none on the crypto path, unlike the stock path's Finnhub
  // limiter); the cron tick bypasses this entirely.
  private primeBackoffUntilMs = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly coingecko: CoinGeckoProvider,
  ) {}

  onModuleInit() {
    // Fire-and-forget: never block bootstrap on CoinGecko — Redis keeps its
    // price keys across api restarts and the 5-min interval self-heals, so
    // blocking `app.listen()` here buys no correctness.
    setTimeout(() => {
      this.logger.log('Starting initial crypto refresh...');
      void this.tick();
    }, FIRST_RUN_DELAY_MS);
  }

  @Interval(REFRESH_INTERVAL_MS)
  async handleInterval() {
    await this.tick();
  }

  async tick() {
    if (this.isProcessing) {
      this.logger.debug('Previous crypto tick still running — skipping');
      return;
    }

    this.isProcessing = true;
    try {
      const { withMapping, withoutMapping } =
        await this.getUniqueCryptoAssets();

      if (withMapping.length === 0 && withoutMapping.length === 0) {
        this.logger.debug('No crypto tickers to refresh');
        return;
      }

      if (withoutMapping.length > 0) {
        this.logger.warn(
          `${withoutMapping.length} CRYPTO asset(s) lack a CoinGecko provider mapping`,
        );
      }

      let cached = 0;

      if (withMapping.length > 0) {
        const prices = await this.coingecko.getBatchPrices(withMapping);
        for (const asset of withMapping) {
          const quote = prices[asset.cryptoAssetId];
          if (quote != null) {
            const redisKey = `${REDIS_PREFIX}CRYPTO:${asset.cryptoAssetId}`;
            const value = {
              ticker: asset.ticker,
              assetType: 'CRYPTO',
              price: quote.price,
              // Trailing-24h change percent; null when CoinGecko omits it.
              changePercent: quote.change24h,
              updatedAt: new Date().toISOString(),
            };
            await this.redis.set(
              redisKey,
              JSON.stringify(value),
              REDIS_PRICE_TTL,
            );
            cached++;
          }
        }
      }

      const total = withMapping.length + withoutMapping.length;
      this.logger.log(
        `Crypto refresh complete: ${cached}/${total} assets priced`,
      );
    } catch (error) {
      this.logger.error(
        `Crypto refresh failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Immediately fetch and cache the price for a single internal crypto asset.
   * Called after creating a new CRYPTO position so the price is available right away
   * without waiting for the next background refresh cycle.
   *
   * Skips if already cached, warns on fetch failure, never throws. During an
   * active failure cooldown (see primeBackoffUntilMs) the fetch is skipped
   * with a debug log — it was doomed anyway; the 5-min cron heals shortly.
   */
  async primeCacheForAsset(
    ticker: string,
    cryptoAssetId: string,
  ): Promise<void> {
    await this.primeCacheForAssets([{ ticker, cryptoAssetId }]);
  }

  /**
   * Batch prime for the read-path self-heal: fetch every uncached asset in ONE
   * CoinGecko `/simple/price` call. Assets already being primed by a concurrent
   * caller are awaited, not re-fetched (per-asset in-flight coalescing, the
   * crypto twin of `StockRefreshService.inFlightPrime`), and after a failed
   * fetch the self-heal pauses for PRIME_FAILURE_COOLDOWN_MS so a 429 storm is
   * not prolonged by doomed per-request re-fires.
   *
   * Skips cached assets, warns on a missing provider mapping, never throws.
   */
  async primeCacheForAssets(
    entries: Array<{ ticker: string; cryptoAssetId: string }>,
  ): Promise<void> {
    const deduped = new Map<string, string>(); // cryptoAssetId → ticker
    for (const e of entries) {
      if (!deduped.has(e.cryptoAssetId)) deduped.set(e.cryptoAssetId, e.ticker);
    }

    const waits: Promise<void>[] = [];
    const fresh = new Map<string, string>();
    for (const [cryptoAssetId, ticker] of deduped) {
      const inFlight = this.inFlightPrime.get(cryptoAssetId);
      if (inFlight) {
        waits.push(inFlight);
      } else {
        fresh.set(cryptoAssetId, ticker);
      }
    }

    if (fresh.size > 0 && Date.now() < this.primeBackoffUntilMs) {
      this.logger.debug(
        `Skipping crypto price prime for ${[...fresh.values()].join(', ')} — self-heal cooling down after a failed fetch`,
      );
    } else if (fresh.size > 0) {
      // doPrimeCacheForAssets never rejects (internal catch), so this shared
      // promise is safe to hand to every coalesced waiter.
      const run = this.doPrimeCacheForAssets(fresh).finally(() => {
        for (const cryptoAssetId of fresh.keys()) {
          this.inFlightPrime.delete(cryptoAssetId);
        }
      });
      for (const cryptoAssetId of fresh.keys()) {
        this.inFlightPrime.set(cryptoAssetId, run);
      }
      waits.push(run);
    }

    await Promise.all(waits);
  }

  private async doPrimeCacheForAssets(
    assets: Map<string, string>, // cryptoAssetId → ticker
  ): Promise<void> {
    try {
      const uncached: Array<{ cryptoAssetId: string; ticker: string }> = [];
      for (const [cryptoAssetId, ticker] of assets) {
        const cached = await this.redis.get(
          `${REDIS_PREFIX}CRYPTO:${cryptoAssetId}`,
        );
        if (!cached) uncached.push({ cryptoAssetId, ticker });
      }
      if (uncached.length === 0) return;

      const mappings = await this.prisma.cryptoProviderMapping.findMany({
        where: {
          provider: 'coingecko',
          cryptoAssetId: { in: uncached.map((a) => a.cryptoAssetId) },
        },
        select: { cryptoAssetId: true, providerAssetId: true },
      });
      const mappingByAssetId = new Map(
        mappings.map((m) => [m.cryptoAssetId, m.providerAssetId]),
      );

      const withMapping: Array<{
        cryptoAssetId: string;
        providerAssetId: string;
      }> = [];
      for (const { cryptoAssetId, ticker } of uncached) {
        const providerAssetId = mappingByAssetId.get(cryptoAssetId);
        if (providerAssetId) {
          withMapping.push({ cryptoAssetId, providerAssetId });
        } else {
          this.logger.warn(
            `Cannot prime cache for ${ticker} (${cryptoAssetId}) — missing CoinGecko mapping`,
          );
        }
      }
      if (withMapping.length === 0) return;

      const prices = await this.coingecko.getBatchPrices(withMapping);
      for (const { cryptoAssetId } of withMapping) {
        const quote = prices[cryptoAssetId];
        if (quote != null) {
          const value = {
            ticker: assets.get(cryptoAssetId),
            assetType: 'CRYPTO',
            price: quote.price,
            // Trailing-24h change percent; null when CoinGecko omits it.
            changePercent: quote.change24h,
            updatedAt: new Date().toISOString(),
          };
          await this.redis.set(
            `${REDIS_PREFIX}CRYPTO:${cryptoAssetId}`,
            JSON.stringify(value),
            REDIS_PRICE_TTL,
          );
        }
      }
    } catch (error) {
      this.primeBackoffUntilMs = Date.now() + PRIME_FAILURE_COOLDOWN_MS;
      this.logger.warn(
        `Failed to prime crypto price cache for ${[...assets.values()].join(', ')} (self-heal paused ${PRIME_FAILURE_COOLDOWN_MS / 1000}s): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private async getUniqueCryptoAssets(): Promise<{
    withMapping: Array<{
      ticker: string;
      cryptoAssetId: string;
      providerAssetId: string;
    }>;
    withoutMapping: string[];
  }> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'CRYPTO', deletedAt: null },
      select: { ticker: true, cryptoAssetId: true },
    });

    const uniqueAssets = new Map<string, string>();
    const withoutMapping: string[] = [];

    for (const pos of positions) {
      if (pos.cryptoAssetId && !uniqueAssets.has(pos.cryptoAssetId)) {
        uniqueAssets.set(pos.cryptoAssetId, pos.ticker);
      }
    }

    // Always refresh the crypto benchmarks (BTC/ETH), regardless of holdings —
    // the open-positions benchmark window-end reads the live price. Resolve the
    // symbol to its canonical CryptoAsset id (ADR-23); a symbol with no row yet
    // (CoinGecko ranked sync hasn't populated it) is simply skipped → null
    // prices downstream, never fabricated.
    const benchmarkSymbols = getCryptoBenchmarks();
    if (benchmarkSymbols.length > 0) {
      const benchmarkAssets = await this.prisma.cryptoAsset.findMany({
        where: { symbol: { in: [...benchmarkSymbols] } },
        select: { id: true, symbol: true },
      });
      for (const asset of benchmarkAssets) {
        if (!uniqueAssets.has(asset.id)) {
          uniqueAssets.set(asset.id, asset.symbol);
        }
      }
    }

    const mappings = await this.prisma.cryptoProviderMapping.findMany({
      where: {
        provider: 'coingecko',
        cryptoAssetId: { in: [...uniqueAssets.keys()] },
      },
      select: { cryptoAssetId: true, providerAssetId: true },
    });
    const mappingByAssetId = new Map(
      mappings.map((m) => [m.cryptoAssetId, m.providerAssetId]),
    );

    const withMapping: Array<{
      ticker: string;
      cryptoAssetId: string;
      providerAssetId: string;
    }> = [];

    for (const [cryptoAssetId, ticker] of uniqueAssets) {
      const providerAssetId = mappingByAssetId.get(cryptoAssetId);
      if (providerAssetId) {
        withMapping.push({ ticker, cryptoAssetId, providerAssetId });
      } else {
        withoutMapping.push(cryptoAssetId);
      }
    }

    return { withMapping, withoutMapping };
  }
}
