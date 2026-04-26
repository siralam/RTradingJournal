import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';

const REDIS_PRICE_TTL = 15 * 60; // 15 minutes (3× the refresh interval for resilience)
const REDIS_PREFIX = 'price:';
const REFRESH_INTERVAL_MS = 300_000; // 5 minutes

@Injectable()
export class CryptoRefreshService implements OnModuleInit {
  private readonly logger = new Logger(CryptoRefreshService.name);
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly coingecko: CoinGeckoProvider,
  ) {}

  async onModuleInit() {
    this.logger.log('Starting initial crypto refresh...');
    await this.tick();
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
      const { withId, withoutId } = await this.getUniqueCryptoCoins();

      if (withId.length === 0 && withoutId.length === 0) {
        this.logger.debug('No crypto tickers to refresh');
        return;
      }

      if (withoutId.length > 0) {
        this.logger.warn(
          `${withoutId.length} CRYPTO position(s) lack a coinGeckoId — using legacy symbol lookup`,
        );
      }

      let cached = 0;

      // New path: fetch by coin ID (unambiguous)
      if (withId.length > 0) {
        const prices = await this.coingecko.getBatchPrices(withId);
        for (const coin of withId) {
          const price = prices[coin.ticker];
          if (price != null) {
            const redisKey = `${REDIS_PREFIX}CRYPTO:${coin.coinGeckoId}`;
            const value = {
              ticker: coin.ticker,
              assetType: 'CRYPTO',
              price,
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

      // Legacy path: fetch by symbol for positions without a coinGeckoId
      if (withoutId.length > 0) {
        const prices = await this.coingecko.getBatchPricesBySymbols(withoutId);
        for (const [ticker, price] of Object.entries(prices)) {
          const redisKey = `${REDIS_PREFIX}CRYPTO:${ticker}`;
          const value = {
            ticker,
            assetType: 'CRYPTO',
            price,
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

      const total = withId.length + withoutId.length;
      this.logger.log(
        `Crypto refresh complete: ${cached}/${total} tickers priced`,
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
   * Immediately fetch and cache the price for a single coin by its CoinGecko ID.
   * Called after creating a new CRYPTO position so the price is available right away
   * without waiting for the next background refresh cycle.
   *
   * Silently skips if already cached. Logs a warning on fetch failure but never throws.
   */
  async primeCacheForCoin(ticker: string, coinGeckoId: string): Promise<void> {
    const redisKey = `${REDIS_PREFIX}CRYPTO:${coinGeckoId}`;
    const cached = await this.redis.get(redisKey);
    if (cached) return;

    try {
      const prices = await this.coingecko.getBatchPrices([
        { ticker, coinGeckoId },
      ]);
      const price = prices[ticker];
      if (price != null) {
        const value = {
          ticker,
          assetType: 'CRYPTO',
          price,
          updatedAt: new Date().toISOString(),
        };
        await this.redis.set(redisKey, JSON.stringify(value), REDIS_PRICE_TTL);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to prime cache for ${ticker} (${coinGeckoId}): ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  private async getUniqueCryptoCoins(): Promise<{
    withId: Array<{ ticker: string; coinGeckoId: string }>;
    withoutId: string[];
  }> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'CRYPTO' },
      select: { ticker: true, coinGeckoId: true },
    });

    const withId: Array<{ ticker: string; coinGeckoId: string }> = [];
    const withoutId: string[] = [];
    const seenIds = new Set<string>();
    const seenTickers = new Set<string>();

    for (const pos of positions) {
      if (pos.coinGeckoId) {
        if (!seenIds.has(pos.coinGeckoId)) {
          seenIds.add(pos.coinGeckoId);
          withId.push({ ticker: pos.ticker, coinGeckoId: pos.coinGeckoId });
        }
      } else {
        if (!seenTickers.has(pos.ticker)) {
          seenTickers.add(pos.ticker);
          withoutId.push(pos.ticker);
        }
      }
    }

    return { withId, withoutId };
  }
}
