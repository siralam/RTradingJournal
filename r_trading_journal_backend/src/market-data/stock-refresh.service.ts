import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';

interface StockEntry {
  ticker: string;
}

const BATCH_SIZE = 60;
const FETCH_SPACING_MS = 1_030; // ~1s between calls to stay under 60/min
const REDIS_PRICE_TTL = 5 * 60; // 5 minutes
const REDIS_PREFIX = 'price:';

@Injectable()
export class StockRefreshService implements OnModuleInit {
  private readonly logger = new Logger(StockRefreshService.name);
  private queue: StockEntry[] = [];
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
        'FinnhubProvider not configured — stock refresh disabled',
      );
      return;
    }
    this.logger.log('Starting initial stock refresh...');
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
        this.logger.debug('No stock tickers to refresh');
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
            `Failed to refresh STOCK:${entry.ticker}: ${error instanceof Error ? error.message : error}`,
          );
        }

        if (i < batch.length - 1) {
          await this.sleep(FETCH_SPACING_MS);
        }
      }

      if (this.queue.length === 0) {
        this.logger.log(
          `Stock refresh cycle complete: ${this.tickersRefreshedInCycle}/${this.totalTickersInCycle} tickers refreshed`,
        );
        this.tickersRefreshedInCycle = 0;
      } else {
        this.logger.debug(
          `Stock tick done: ${fetched} fetched, ${this.queue.length} remaining in queue`,
        );
      }
    } finally {
      this.isProcessing = false;
    }
  }

  private async rebuildQueue(): Promise<void> {
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK' },
      select: { ticker: true },
      distinct: ['ticker'],
    });

    const seen = new Set<string>();
    this.queue = [];

    for (const pos of positions) {
      if (!seen.has(pos.ticker)) {
        seen.add(pos.ticker);
        this.queue.push({ ticker: pos.ticker });
      }
    }

    this.totalTickersInCycle = this.queue.length;
    this.tickersRefreshedInCycle = 0;

    this.logger.log(
      `Stock queue rebuilt: ${this.queue.length} unique tickers to refresh`,
    );
  }

  private async fetchAndCache(entry: StockEntry): Promise<void> {
    const redisKey = `${REDIS_PREFIX}STOCK:${entry.ticker}`;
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

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
