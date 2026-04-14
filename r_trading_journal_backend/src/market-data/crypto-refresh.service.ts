import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';

const REDIS_PRICE_TTL = 10 * 60; // 10 minutes (longer than stocks since refresh is less frequent)
const REDIS_PREFIX = 'price:';
const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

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
      const tickers = await this.getUniqueCryptoTickers();
      if (tickers.length === 0) {
        this.logger.debug('No crypto tickers to refresh');
        return;
      }

      const prices = await this.coingecko.getBatchPrices(tickers);
      let cached = 0;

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

      this.logger.log(
        `Crypto refresh complete: ${cached}/${tickers.length} tickers priced`,
      );
    } catch (error) {
      this.logger.error(
        `Crypto refresh failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }

  private async getUniqueCryptoTickers(): Promise<string[]> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'CRYPTO' },
      select: { ticker: true },
      distinct: ['ticker'],
    });
    return positions.map((p) => p.ticker);
  }
}
