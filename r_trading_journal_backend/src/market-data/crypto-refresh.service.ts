import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CryptoLivePriceRouter } from './crypto-live-price.router';
import { LiveCryptoQuote } from './providers/live-crypto-price-provider.interface';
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
  // On-demand quotes (fetchQuoteOnDemand) keep their OWN pause, apart from
  // primeBackoffUntilMs: a user's failed lookup must not pause the read-path
  // self-heal that the dashboard depends on, and the other way round. It is
  // kept PER ASSET (id → pause end): one coin that a failed provider left
  // unpriced says nothing about another coin, which a second provider may
  // price fine.
  private readonly onDemandBackoffUntilMs = new Map<string, number>();
  // Per-asset in-flight coalescing of on-demand quotes.
  private readonly inFlightOnDemand = new Map<
    string,
    Promise<LiveCryptoQuote | null>
  >();
  // After a failed prime, suppress further self-heal fetches until this
  // instant. Live-crypto rate limits (e.g. CoinGecko 429s) are per-IP quota,
  // not per-asset, so one global cooldown is correct: during a rate-limit
  // storm every read-path re-fire is doomed AND eats the same quota the 5-min
  // cron needs to recover — backing off shortens the storm instead of
  // prolonging it. NOT a hard rate limiter (there is none on the crypto path,
  // unlike the stock path's Finnhub limiter); the cron tick bypasses this
  // entirely.
  private primeBackoffUntilMs = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly livePrices: CryptoLivePriceRouter,
  ) {}

  onModuleInit() {
    // Fire-and-forget: never block bootstrap on a price provider — Redis keeps
    // its price keys across api restarts and the 5-min interval self-heals, so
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
      const assets = await this.getUniqueCryptoAssets();

      if (assets.size === 0) {
        this.logger.debug('No crypto tickers to refresh');
        return;
      }

      const { prices, unmapped, failedProviders } =
        await this.livePrices.fetchPrices([...assets.keys()]);

      if (unmapped.length > 0) {
        this.logger.warn(
          `${unmapped.length} CRYPTO asset(s) lack a live-price provider mapping`,
        );
      }
      if (failedProviders.length > 0) {
        // Keep a provider outage during the scheduled refresh visible at
        // ERROR level (the router's own log is only a WARN) — operators/alerts
        // keyed on refresh failures must not go silent.
        this.logger.error(
          `Crypto refresh failed for provider(s) ${failedProviders.join(', ')}`,
        );
      }

      let cached = 0;
      for (const [cryptoAssetId, ticker] of assets) {
        const quote = prices[cryptoAssetId];
        if (quote != null) {
          await this.writeQuote(cryptoAssetId, ticker, quote);
          cached++;
        }
      }

      this.logger.log(
        `Crypto refresh complete: ${cached}/${assets.size} assets priced`,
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
   * routed batch (one call per live provider that still has unpriced assets —
   * see `CryptoLivePriceRouter`). Assets already being primed by a concurrent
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

  /**
   * Fetch one asset's live quote for an interactive lookup — the
   * asset may be held by nobody. Always asks the providers, and does NOT write
   * the shared `price:` cache (see `on-demand-quote.ts` for why). Concurrent
   * calls for one asset share one fetch.
   *
   * Returns `null` when there is no price to give: no provider can price the
   * asset, the providers failed, or this asset is cooling down after a
   * failed fetch. Never throws. The pause is per asset (one coin left unpriced
   * says nothing about another that a second provider may price) and is apart
   * from the read-path self-heal's pause, so a user's failed lookup cannot stall
   * the self-heal the dashboard depends on.
   */
  async fetchQuoteOnDemand(
    cryptoAssetId: string,
  ): Promise<LiveCryptoQuote | null> {
    const existing = this.inFlightOnDemand.get(cryptoAssetId);
    if (existing) return existing;
    if (Date.now() < (this.onDemandBackoffUntilMs.get(cryptoAssetId) ?? 0)) {
      return null;
    }

    const promise = this.doFetchQuoteOnDemand(cryptoAssetId).finally(() => {
      this.inFlightOnDemand.delete(cryptoAssetId);
    });
    this.inFlightOnDemand.set(cryptoAssetId, promise);
    return promise;
  }

  private async doFetchQuoteOnDemand(
    cryptoAssetId: string,
  ): Promise<LiveCryptoQuote | null> {
    try {
      const { prices, failedProviders } = await this.livePrices.fetchPrices([
        cryptoAssetId,
      ]);
      const quote = prices[cryptoAssetId] ?? null;
      // Pause only when a provider was down AND nothing priced the asset. A
      // fallback provider that did answer means lookups still work, so there
      // is nothing to wait for.
      if (quote === null && failedProviders.length > 0) {
        this.pauseOnDemand(cryptoAssetId);
        this.logger.warn(
          `On-demand crypto quote for ${cryptoAssetId}: provider(s) ${failedProviders.join(', ')} unavailable (this asset paused ${PRIME_FAILURE_COOLDOWN_MS / 1000}s)`,
        );
      }
      return quote;
    } catch (error) {
      // Unexpected (e.g. a DB error while reading the provider mappings).
      this.pauseOnDemand(cryptoAssetId);
      this.logger.warn(
        `On-demand crypto quote for ${cryptoAssetId} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /** Pause on-demand fetches of one asset, and drop the pauses that ended
   * (so the map only ever holds assets that failed in the last minute). */
  private pauseOnDemand(cryptoAssetId: string): void {
    const now = Date.now();
    for (const [id, until] of this.onDemandBackoffUntilMs) {
      if (until <= now) this.onDemandBackoffUntilMs.delete(id);
    }
    this.onDemandBackoffUntilMs.set(
      cryptoAssetId,
      now + PRIME_FAILURE_COOLDOWN_MS,
    );
  }

  private async doPrimeCacheForAssets(
    assets: Map<string, string>, // cryptoAssetId → ticker
  ): Promise<void> {
    try {
      const uncached: string[] = [];
      for (const cryptoAssetId of assets.keys()) {
        const cached = await this.redis.get(
          `${REDIS_PREFIX}CRYPTO:${cryptoAssetId}`,
        );
        if (!cached) uncached.push(cryptoAssetId);
      }
      if (uncached.length === 0) return;

      const { prices, unmapped, failedProviders } =
        await this.livePrices.fetchPrices(uncached);

      for (const cryptoAssetId of unmapped) {
        this.logger.warn(
          `Cannot prime cache for ${assets.get(cryptoAssetId)} (${cryptoAssetId}) — no live-price provider mapping`,
        );
      }

      for (const cryptoAssetId of uncached) {
        const quote = prices[cryptoAssetId];
        if (quote != null) {
          await this.writeQuote(
            cryptoAssetId,
            assets.get(cryptoAssetId)!,
            quote,
          );
        }
      }

      if (failedProviders.length > 0) {
        // A provider was down for this fetch (the router already logged it).
        // Pause the self-heal so a rate-limit storm is not prolonged.
        // Accepted nuance: this keys on "a provider threw", not "assets were
        // left unpriced" — with >1 registered provider a blip that a fallback
        // fully healed still pauses the self-heal for one cooldown. Cheap and
        // safe: the cron tick bypasses the cooldown entirely.
        this.primeBackoffUntilMs = Date.now() + PRIME_FAILURE_COOLDOWN_MS;
        this.logger.warn(
          `Failed to prime crypto price cache for ${[...assets.values()].join(', ')} (self-heal paused ${PRIME_FAILURE_COOLDOWN_MS / 1000}s): provider(s) ${failedProviders.join(', ')} unavailable`,
        );
      }
    } catch (error) {
      // Unexpected (e.g. DB error resolving mappings) — same cooldown contract.
      this.primeBackoffUntilMs = Date.now() + PRIME_FAILURE_COOLDOWN_MS;
      this.logger.warn(
        `Failed to prime crypto price cache for ${[...assets.values()].join(', ')} (self-heal paused ${PRIME_FAILURE_COOLDOWN_MS / 1000}s): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private async writeQuote(
    cryptoAssetId: string,
    ticker: string,
    quote: LiveCryptoQuote,
  ): Promise<void> {
    const value = {
      ticker,
      assetType: 'CRYPTO',
      price: quote.price,
      // Trailing-24h change percent; null when the provider omits it.
      changePercent: quote.change24h,
      updatedAt: new Date().toISOString(),
    };
    await this.redis.set(
      `${REDIS_PREFIX}CRYPTO:${cryptoAssetId}`,
      JSON.stringify(value),
      REDIS_PRICE_TTL,
    );
  }

  /**
   * Unique held CRYPTO assets (id → ticker), unioned with the crypto
   * benchmarks. Provider mapping resolution happens in the router — this
   * discovery is mapping-agnostic.
   */
  private async getUniqueCryptoAssets(): Promise<Map<string, string>> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'CRYPTO', deletedAt: null },
      select: { ticker: true, cryptoAssetId: true },
    });

    const uniqueAssets = new Map<string, string>();
    for (const pos of positions) {
      if (pos.cryptoAssetId && !uniqueAssets.has(pos.cryptoAssetId)) {
        uniqueAssets.set(pos.cryptoAssetId, pos.ticker);
      }
    }

    // Always refresh the crypto benchmarks (BTC/ETH), regardless of holdings —
    // the open-positions benchmark window-end reads the live price. Resolve the
    // symbol to its canonical CryptoAsset id (ADR-23); a symbol with no row yet
    // (the ranked asset sync hasn't populated it) is simply skipped → null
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

    return uniqueAssets;
  }
}
