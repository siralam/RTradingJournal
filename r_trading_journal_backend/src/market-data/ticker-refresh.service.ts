import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';

interface TickerEntry {
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
}

const BATCH_SIZE = 58; // leave 2 calls/min buffer for on-demand requests
const FETCH_SPACING_MS = 1_030; // ~1s between calls to stay under 60/min
const REDIS_PRICE_TTL = 5 * 60; // 5 minutes
const REDIS_PREFIX = 'price:';

@Injectable()
export class TickerRefreshService implements OnModuleInit {
  private readonly logger = new Logger(TickerRefreshService.name);
  private queue: TickerEntry[] = [];
  private isProcessing = false;
  private totalTickersInCycle = 0;
  private tickersRefreshedInCycle = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly finnhub: FinnhubProvider,
  ) {}

  async onModuleInit() {
    if (!this.finnhub.isConfigured) {
      this.logger.warn(
        'FinnhubProvider not configured — ticker refresh disabled',
      );
      return;
    }
    this.logger.log('Starting initial ticker refresh...');
    await this.tick();
  }

  @Interval(60_000)
  async handleInterval() {
    await this.tick();
  }

  async tick() {
    if (!this.finnhub.isConfigured) return;

    if (this.isProcessing) {
      this.logger.debug('Previous tick still running — skipping');
      return;
    }

    this.isProcessing = true;
    try {
      if (this.queue.length === 0) {
        await this.rebuildQueue();
      }

      if (this.queue.length === 0) {
        this.logger.debug('No tickers to refresh');
        return;
      }

      const batch = this.queue.splice(0, BATCH_SIZE);
      let fetched = 0;

      for (let i = 0; i < batch.length; i++) {
        const entry = batch[i];
        try {
          await this.fetchAndCache(entry);
          fetched++;
          this.tickersRefreshedInCycle++;
        } catch (error) {
          this.logger.error(
            `Failed to refresh ${entry.assetType}:${entry.ticker}: ${error instanceof Error ? error.message : error}`,
          );
        }

        if (i < batch.length - 1) {
          await this.sleep(FETCH_SPACING_MS);
        }
      }

      if (this.queue.length === 0) {
        this.logger.log(
          `Refresh cycle complete: ${this.tickersRefreshedInCycle}/${this.totalTickersInCycle} tickers refreshed`,
        );
        this.tickersRefreshedInCycle = 0;
      } else {
        this.logger.debug(
          `Tick done: ${fetched} fetched, ${this.queue.length} remaining in queue`,
        );
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async rebuildQueue(): Promise<void> {
    const positions = await this.prisma.position.findMany({
      select: { ticker: true, assetType: true },
      distinct: ['ticker', 'assetType'],
    });

    const seen = new Set<string>();
    this.queue = [];

    for (const pos of positions) {
      const key = `${pos.assetType}:${pos.ticker}`;
      if (!seen.has(key)) {
        seen.add(key);
        this.queue.push({
          ticker: pos.ticker,
          assetType: pos.assetType as 'STOCK' | 'CRYPTO',
        });
      }
    }

    this.totalTickersInCycle = this.queue.length;
    this.tickersRefreshedInCycle = 0;

    this.logger.log(
      `Queue rebuilt: ${this.queue.length} unique tickers to refresh`,
    );
  }

  private async fetchAndCache(entry: TickerEntry): Promise<void> {
    const redisKey = `${REDIS_PREFIX}${entry.assetType}:${entry.ticker}`;

    if (entry.assetType === 'CRYPTO') {
      const data = await this.finnhub.getCryptoQuote(entry.ticker);
      const cached = {
        ticker: entry.ticker,
        assetType: 'CRYPTO',
        price: data.price,
        updatedAt: new Date().toISOString(),
      };
      await this.redis.set(redisKey, JSON.stringify(cached), REDIS_PRICE_TTL);
    } else {
      const data = await this.finnhub.getQuote(entry.ticker);
      const cached = {
        ticker: entry.ticker,
        assetType: 'STOCK',
        price: data.price,
        open: data.open,
        high: data.high,
        low: data.low,
        previousClose: data.previousClose,
        change: data.change,
        changePercent: data.changePercent,
        volume: 0,
        latestTradingDay: '',
        updatedAt: new Date().toISOString(),
      };
      await this.redis.set(redisKey, JSON.stringify(cached), REDIS_PRICE_TTL);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
