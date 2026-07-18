import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { getCryptoBenchmarks } from '../common/benchmarks';

const REDIS_PRICE_TTL = 15 * 60; // 15 minutes (3× the refresh interval for resilience)
const REDIS_PREFIX = 'price:';
const REFRESH_INTERVAL_MS = 300_000; // 5 minutes
// Deferred first run: let the app finish booting (bind the port) before the
// initial refresh — same pattern as BackfillService / StockAssetBackfillService.
const FIRST_RUN_DELAY_MS = 30_000;

@Injectable()
export class CryptoRefreshService implements OnModuleInit {
  private readonly logger = new Logger(CryptoRefreshService.name);
  private isProcessing = false;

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
   * Silently skips if already cached. Logs a warning on fetch failure but never throws.
   */
  async primeCacheForAsset(
    ticker: string,
    cryptoAssetId: string,
  ): Promise<void> {
    const redisKey = `${REDIS_PREFIX}CRYPTO:${cryptoAssetId}`;
    const cached = await this.redis.get(redisKey);
    if (cached) return;

    try {
      const providerMapping = await this.prisma.cryptoProviderMapping.findFirst(
        {
          where: { provider: 'coingecko', cryptoAssetId },
        },
      );
      if (!providerMapping) {
        this.logger.warn(
          `Cannot prime cache for ${ticker} (${cryptoAssetId}) — missing CoinGecko mapping`,
        );
        return;
      }

      const prices = await this.coingecko.getBatchPrices([
        {
          cryptoAssetId,
          providerAssetId: providerMapping.providerAssetId,
        },
      ]);
      const quote = prices[cryptoAssetId];
      if (quote != null) {
        const value = {
          ticker,
          assetType: 'CRYPTO',
          price: quote.price,
          // Trailing-24h change percent; null when CoinGecko omits it.
          changePercent: quote.change24h,
          updatedAt: new Date().toISOString(),
        };
        await this.redis.set(redisKey, JSON.stringify(value), REDIS_PRICE_TTL);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to prime cache for ${ticker} (${cryptoAssetId}): ${error instanceof Error ? error.message : error}`,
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
