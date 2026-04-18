import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { InvalidStockSymbolError } from './errors/invalid-stock-symbol.error';

interface StockEntry {
  ticker: string;
  finnhubSymbolId?: string | null;
}

const FETCH_SPACING_MS = 1_030; // ~1s between calls to spread load throughout the minute
const REDIS_PRICE_TTL = 5 * 60; // 5 minutes
const REDIS_PREFIX = 'price:';

export type PrimeCacheOutcome =
  | 'ALREADY_CACHED' // ticker was already warm in Redis (previously validated)
  | 'CACHED' // fetched from Finnhub and written to Redis
  | 'RATE_LIMITED' // rate limit exhausted; ticker is cold and unvalidated
  | 'FETCH_ERROR' // transient Finnhub/network error (not an invalid symbol)
  | 'NOT_CONFIGURED'; // Finnhub API key missing — critical infra issue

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
    private readonly rateLimiter: FinnhubRateLimiterService,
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

      let fetched = 0;

      while (this.queue.length > 0) {
        if (!this.rateLimiter.tryConsume()) {
          this.logger.warn(
            `Rate limit exhausted mid-tick — ${this.queue.length} tickers deferred to next tick`,
          );
          break;
        }

        // shift() is in the same synchronous block as tryConsume() — atomic in Node.js
        const entry = this.queue.shift()!;

        try {
          await this.fetchAndCache(entry);
          fetched++;
          this.tickersRefreshedInCycle++;
        } catch (error) {
          if (error instanceof InvalidStockSymbolError) {
            this.logger.warn(
              `Skipping invalid ticker in refresh queue: ${entry.ticker}`,
            );
          } else {
            this.logger.error(
              `Failed to refresh STOCK:${entry.ticker}: ${error instanceof Error ? error.message : error}`,
            );
          }
        }

        if (this.queue.length > 0) {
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

  /**
   * Validate a stock ticker against Finnhub and write its price to Redis immediately.
   * Called synchronously during position creation before the DB insert.
   *
   * `finnhubSymbolId` (optional) is the exact symbol used to query Finnhub
   * (e.g. "AAPL.MX"). If omitted, the user-facing ticker is used as the query.
   * The Redis key always uses the user-facing ticker.
   *
   * Returns a PrimeCacheOutcome indicating the result.
   * Throws InvalidStockSymbolError if the ticker is not found in Finnhub — caller must not create the position.
   */
  async primeCacheIfMissing(
    ticker: string,
    finnhubSymbolId?: string | null,
  ): Promise<PrimeCacheOutcome> {
    if (!this.finnhub.isConfigured) {
      this.logger.error(
        'CRITICAL: Finnhub is not configured — stock positions cannot be validated or priced',
      );
      return 'NOT_CONFIGURED';
    }

    const redisKey = `${REDIS_PREFIX}STOCK:${ticker}`;
    if (await this.redis.get(redisKey)) {
      return 'ALREADY_CACHED';
    }

    if (!this.rateLimiter.tryConsume()) {
      this.logger.warn(
        `Rate limit exhausted, cannot validate new ticker ${ticker}`,
      );
      return 'RATE_LIMITED';
    }

    try {
      await this.fetchAndCache({ ticker, finnhubSymbolId });
      return 'CACHED';
    } catch (error) {
      if (error instanceof InvalidStockSymbolError) {
        this.logger.warn(
          `Invalid stock symbol ${ticker} rejected at position creation`,
        );
        throw error; // propagate — caller must not create the position
      }
      this.logger.error(
        `Failed immediate fetch for ${ticker}: ${error instanceof Error ? error.message : error}`,
      );
      return 'FETCH_ERROR';
    }
  }

  private async rebuildQueue(): Promise<void> {
    // Pull all stock positions and dedupe by ticker; prefer any row that has a
    // resolved finnhubSymbolId (legacy rows without one fall back to ticker).
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK' },
      select: { ticker: true, finnhubSymbolId: true },
    });

    const byTicker = new Map<string, StockEntry>();
    for (const pos of positions) {
      const existing = byTicker.get(pos.ticker);
      if (!existing || (!existing.finnhubSymbolId && pos.finnhubSymbolId)) {
        byTicker.set(pos.ticker, {
          ticker: pos.ticker,
          finnhubSymbolId: pos.finnhubSymbolId,
        });
      }
    }

    this.queue = Array.from(byTicker.values());
    this.totalTickersInCycle = this.queue.length;
    this.tickersRefreshedInCycle = 0;

    this.logger.log(
      `Stock queue rebuilt: ${this.queue.length} unique tickers to refresh`,
    );
  }

  private async fetchAndCache(entry: StockEntry): Promise<void> {
    const redisKey = `${REDIS_PREFIX}STOCK:${entry.ticker}`;
    const querySymbol = entry.finnhubSymbolId ?? entry.ticker;
    const data = await this.finnhub.getQuote(querySymbol);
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
