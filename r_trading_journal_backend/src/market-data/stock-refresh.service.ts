import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { InvalidStockSymbolError } from './errors/invalid-stock-symbol.error';
import type { MarketDataProvider } from './providers/market-data-provider.interface';
import { isStockMarketOpen } from './market-hours';
import { getStockBenchmarks } from '../common/benchmarks';

interface StockEntry {
  ticker: string;
  canonicalSymbol?: string | null;
  currency?: string | null;
}

const MAX_CONCURRENT_REFRESHES = 5;
// Long safety TTL, re-applied on every write. While a ticker is held the
// background refresh rewrites it every ~60s during market open (and the
// off-hours read self-heal primes it on demand), so it effectively never
// expires — the longest market closure is far under 7 days. The TTL exists
// only to auto-reap keys for tickers nobody holds anymore (orphan cleanup),
// not as a freshness gate: freshness is the cached `updatedAt`, governed by
// the refresh interval, not by expiry.
const REDIS_PRICE_TTL = 7 * 24 * 60 * 60; // 7 days
const REDIS_PREFIX = 'price:';

export type PrimeCacheOutcome =
  | 'ALREADY_CACHED' // ticker was already warm in Redis (previously validated)
  | 'CACHED' // fetched from upstream provider and written to Redis
  | 'RATE_LIMITED' // Finnhub rate limit exhausted; US ticker is cold and unvalidated
  | 'FETCH_ERROR' // transient upstream/network error (not an invalid symbol)
  | 'NOT_CONFIGURED'; // Finnhub API key missing and ticker is US-only — critical infra issue

@Injectable()
export class StockRefreshService implements OnModuleInit {
  private readonly logger = new Logger(StockRefreshService.name);
  private queue: StockEntry[] = [];
  private isProcessing = false;
  private totalTickersInCycle = 0;
  private tickersRefreshedInCycle = 0;
  private readonly inFlightPrime = new Map<
    string,
    Promise<PrimeCacheOutcome>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly finnhub: FinnhubProvider,
    private readonly yahoo: YahooProvider,
    private readonly rateLimiter: FinnhubRateLimiterService,
  ) {}

  async onModuleInit() {
    // Yahoo needs no configuration and serves all non-US tickers even without
    // a Finnhub key, so the refresh cycle always runs.
    if (!this.finnhub.isConfigured) {
      this.logger.warn(
        'FinnhubProvider not configured — US stock refresh disabled (non-US stocks still refresh via Yahoo)',
      );
    }
    this.logger.log('Starting initial stock refresh...');
    await this.tick();
  }

  @Interval(60_000)
  async handleInterval() {
    await this.tick();
  }

  async tick() {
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
      const inFlight = new Set<Promise<void>>();

      while (this.queue.length > 0) {
        const entry = this.queue[0];
        const usesFinnhub = this.shouldUseFinnhub(entry.canonicalSymbol);

        if (usesFinnhub) {
          if (!this.finnhub.isConfigured) {
            // Drop US tickers silently this tick if Finnhub is unconfigured.
            this.queue.shift();
            continue;
          }
          if (!this.rateLimiter.tryConsume()) {
            this.logger.warn(
              `Finnhub rate limit exhausted mid-tick — ${this.queue.length} US tickers deferred to next tick`,
            );
            break;
          }
        }

        // shift() stays in the same synchronous block as tryConsume() for Finnhub tickers.
        this.queue.shift();

        if (inFlight.size >= MAX_CONCURRENT_REFRESHES) {
          await Promise.race(inFlight);
        }

        const task: Promise<void> = this.fetchAndCache(entry)
          .then(() => {
            fetched++;
            this.tickersRefreshedInCycle++;
          })
          .catch((error) => {
            if (error instanceof InvalidStockSymbolError) {
              this.logger.warn(
                `Skipping invalid ticker in refresh queue: ${entry.ticker}`,
              );
            } else {
              this.logger.error(
                `Failed to refresh STOCK:${entry.ticker}: ${error instanceof Error ? error.message : error}`,
              );
            }
          })
          .finally(() => {
            inFlight.delete(task);
          });
        inFlight.add(task);
      }

      // Wait for any outstanding requests from this tick to settle before
      // releasing the isProcessing lock.
      if (inFlight.size > 0) {
        await Promise.all(inFlight);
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
   * Validate a stock ticker and write its price to Redis immediately. Called
   * synchronously during position creation before the DB insert.
   *
   * Routing: symbols containing a dot (e.g. "2828.HK", "VOD.L") are resolved
   * via Yahoo Finance; plain symbols (e.g. "AAPL") go to Finnhub. Finnhub's
   * free tier returns 403 for non-US `/quote` calls, so Yahoo is required to
   * cover those exchanges during development.
   *
   * The Redis key always uses the user-facing ticker.
   *
   * Returns a PrimeCacheOutcome indicating the result.
   * Throws InvalidStockSymbolError if the ticker is not found upstream — caller must not create the position.
   */
  async primeCacheIfMissing(
    ticker: string,
    canonicalSymbol?: string | null,
  ): Promise<PrimeCacheOutcome> {
    // Coalesce concurrent calls for the same ticker so two simultaneous
    // position creations don't both consume a rate-limit token and double-fetch
    // upstream. All callers share the same outcome (including thrown
    // InvalidStockSymbolError).
    const existing = this.inFlightPrime.get(ticker);
    if (existing) return existing;

    const promise = this.doPrimeCacheIfMissing(ticker, canonicalSymbol).finally(
      () => {
        this.inFlightPrime.delete(ticker);
      },
    );
    this.inFlightPrime.set(ticker, promise);
    return promise;
  }

  private async doPrimeCacheIfMissing(
    ticker: string,
    canonicalSymbol?: string | null,
  ): Promise<PrimeCacheOutcome> {
    const redisKey = `${REDIS_PREFIX}STOCK:${ticker}`;
    if (await this.redis.get(redisKey)) {
      return 'ALREADY_CACHED';
    }

    const usesFinnhub = this.shouldUseFinnhub(canonicalSymbol);

    if (usesFinnhub) {
      if (!this.finnhub.isConfigured) {
        this.logger.error(
          'CRITICAL: Finnhub is not configured — US stock positions cannot be validated or priced',
        );
        return 'NOT_CONFIGURED';
      }
      if (!this.rateLimiter.tryConsume()) {
        this.logger.warn(
          `Finnhub rate limit exhausted, cannot validate new US ticker ${ticker}`,
        );
        return 'RATE_LIMITED';
      }
    }

    try {
      await this.fetchAndCache({ ticker, canonicalSymbol });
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
    // resolved canonicalSymbol (legacy rows without one fall back to ticker).
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK' },
      select: { ticker: true, canonicalSymbol: true, currency: true },
    });

    const byTicker = new Map<string, StockEntry>();
    for (const pos of positions) {
      const existing = byTicker.get(pos.ticker);
      if (!existing || (!existing.canonicalSymbol && pos.canonicalSymbol)) {
        byTicker.set(pos.ticker, {
          ticker: pos.ticker,
          canonicalSymbol: pos.canonicalSymbol,
          currency: pos.currency,
        });
      }
    }

    // Always refresh the stock benchmarks, regardless of whether any user holds
    // them — the open-positions benchmark window-end reads the live price. They
    // are bare US tickers (USD, no dot → Finnhub). Don't override a real
    // held-position row if a user happens to hold the same ticker.
    for (const symbol of getStockBenchmarks()) {
      if (!byTicker.has(symbol)) {
        byTicker.set(symbol, {
          ticker: symbol,
          canonicalSymbol: symbol,
          currency: 'USD',
        });
      }
    }

    // Market-hours gating (design §5): only enqueue tickers whose market is
    // approximately open now. Closed-market tickers are re-evaluated on the
    // next rebuild (~every cycle), so they resume automatically when the
    // market opens. Unknown currencies err open (see market-hours.ts).
    const now = new Date();
    const all = Array.from(byTicker.values());
    this.queue = all.filter((e) => isStockMarketOpen(e.currency, now));
    this.totalTickersInCycle = this.queue.length;
    this.tickersRefreshedInCycle = 0;

    const skipped = all.length - this.queue.length;
    this.logger.log(
      `Stock queue rebuilt: ${this.queue.length} unique tickers to refresh` +
        (skipped > 0 ? ` (${skipped} skipped — market closed)` : ''),
    );
  }

  private async fetchAndCache(entry: StockEntry): Promise<void> {
    const redisKey = `${REDIS_PREFIX}STOCK:${entry.ticker}`;
    const querySymbol = entry.canonicalSymbol ?? entry.ticker;
    const provider: MarketDataProvider = this.shouldUseFinnhub(
      entry.canonicalSymbol,
    )
      ? this.finnhub
      : this.yahoo;
    const data = await provider.getQuote(querySymbol);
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
      // The live quote source carries no volume / trading-day; omit them rather
      // than fabricate 0 / '' (never-0 rule). The egress maps absent → null.
      updatedAt: new Date().toISOString(),
    };
    await this.redis.set(redisKey, JSON.stringify(cached), REDIS_PRICE_TTL);
  }

  /**
   * Routing rule: Finnhub covers US symbols (no suffix, e.g. "AAPL"). Any
   * symbol with a dot suffix (e.g. "2828.HK", "VOD.L") is considered non-US
   * and goes through Yahoo. Finnhub's free plan returns 403 on non-US quotes,
   * which is why the split exists.
   *
   * If canonicalSymbol is null/undefined we conservatively assume US/Finnhub —
   * legacy positions predate the symbol-resolution flow and are mostly US.
   */
  private shouldUseFinnhub(canonicalSymbol?: string | null): boolean {
    if (!canonicalSymbol) return true;
    return !canonicalSymbol.includes('.');
  }
}
