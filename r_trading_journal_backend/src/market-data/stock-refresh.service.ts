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
import { usesFinnhubQuote } from './symbol-venue';
import { getStockBenchmarks } from '../common/benchmarks';
import {
  STOCK_PRICE_CACHE_TTL_SECONDS,
  parseCachedStockPrice,
  stockListingSymbol,
  stockPriceCacheKey,
} from './stock-price-cache';
import type { StockPriceRecord } from './stock-price-cache';

interface StockEntry {
  ticker: string;
  canonicalSymbol?: string | null;
  currency?: string | null;
  /**
   * The listing's stored venue (`StockAsset.exchange.exchangeCode`), when
   * known — the authoritative Finnhub-vs-Yahoo router (ADR-56: the string
   * alone cannot tell "MKC.V" NYSE class share from a TSX Venture listing).
   * Absent → `usesFinnhubQuote` falls back to the string heuristic.
   */
  exchangeCode?: string | null;
}

const MAX_CONCURRENT_REFRESHES = 5;
// Deferred first run: let the app finish booting (bind the port) before the
// initial refresh — same pattern as BackfillService / StockAssetBackfillService.
const FIRST_RUN_DELAY_MS = 30_000;
// The live-price cache key + TTL are the shared contract in `stock-price-cache.ts`
// (single source of truth — the writer here and the reconcile healer must agree
// byte-for-byte). While a ticker is held the background refresh rewrites it
// every ~60s during market open, so it effectively never expires; the TTL only
// auto-reaps keys for tickers nobody holds anymore.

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

  onModuleInit() {
    // Yahoo needs no configuration and serves all non-US tickers even without
    // a Finnhub key, so the refresh cycle always runs.
    if (!this.finnhub.isConfigured) {
      this.logger.warn(
        'FinnhubProvider not configured — US stock refresh disabled (non-US stocks still refresh via Yahoo)',
      );
    }
    // Fire-and-forget: never block bootstrap on upstream providers — Redis
    // keeps its price keys across api restarts and read paths self-heal on
    // cache miss, so blocking `app.listen()` here buys no correctness.
    setTimeout(() => {
      this.logger.log('Starting initial stock refresh...');
      void this.tick();
    }, FIRST_RUN_DELAY_MS);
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
        const usesFinnhub = usesFinnhubQuote(
          entry.canonicalSymbol,
          entry.exchangeCode,
        );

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
                `Skipping invalid ticker in refresh queue: ${stockListingSymbol(entry)}`,
              );
            } else {
              this.logger.error(
                `Failed to refresh STOCK:${stockListingSymbol(entry)}: ${error instanceof Error ? error.message : error}`,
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
    } catch (error) {
      // Per-ticker fetch errors are caught per task above; this guards the
      // shared steps (queue rebuild DB queries) — a transient failure must
      // not become an unhandled rejection, it just retries next interval.
      this.logger.error(
        `Stock refresh tick failed: ${error instanceof Error ? error.message : error}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Validate a stock ticker and write its price to Redis immediately. Called
   * synchronously during position creation before the DB insert.
   *
   * Routing: the stored venue decides Finnhub (US) vs Yahoo (everything
   * else) when known; otherwise the string heuristic — plain symbols
   * ("AAPL") and US class shares ("BRK.B") go to Finnhub, venue-suffixed
   * symbols ("2828.HK", "VOD.L") to Yahoo (ADR-56). Finnhub's free tier
   * returns 403 for non-US `/quote` calls, which is why the split exists.
   *
   * The Redis key is the LISTING (`canonicalSymbol ?? ticker`), never the
   * typed ticker — the same key every reader derives (ADR-76 amendment).
   *
   * Returns a PrimeCacheOutcome indicating the result.
   * Throws InvalidStockSymbolError if the ticker is not found upstream — caller must not create the position.
   */
  async primeCacheIfMissing(
    ticker: string,
    canonicalSymbol?: string | null,
  ): Promise<PrimeCacheOutcome> {
    // Coalesce concurrent calls for the same LISTING so two simultaneous
    // position creations don't both consume a rate-limit token and double-fetch
    // upstream. All callers share the same outcome (including thrown
    // InvalidStockSymbolError). Keyed on the listing, not the typed ticker:
    // `SHOP` → SHOP.TO and `SHOP` → SHOP are two fetches, not one.
    const listing = stockListingSymbol({ ticker, canonicalSymbol });
    const existing = this.inFlightPrime.get(listing);
    if (existing) return existing;

    const promise = this.doPrimeCacheIfMissing(ticker, canonicalSymbol).finally(
      () => {
        this.inFlightPrime.delete(listing);
      },
    );
    this.inFlightPrime.set(listing, promise);
    return promise;
  }

  private async doPrimeCacheIfMissing(
    ticker: string,
    canonicalSymbol?: string | null,
  ): Promise<PrimeCacheOutcome> {
    const redisKey = stockPriceCacheKey(
      stockListingSymbol({ ticker, canonicalSymbol }),
    );
    const existing = await this.redis.get(redisKey);
    // "Present" must mean PARSEABLE, not merely "the key exists". The readers
    // treat an unparseable record as a miss; if this gate kept answering
    // ALREADY_CACHED for that same record, the two would disagree forever — the
    // reader falling through to a billed provider call on every request, the
    // writer refusing to repair, and the record surviving the full 7-day TTL
    // (which is re-applied on every write). Re-priming is the repair edge that
    // makes a corrupt record self-healing.
    if (existing && parseCachedStockPrice(existing)) {
      return 'ALREADY_CACHED';
    }

    const exchangeCode = await this.lookupVenue(canonicalSymbol);
    const usesFinnhub = usesFinnhubQuote(canonicalSymbol, exchangeCode);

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
      await this.fetchAndCache({ ticker, canonicalSymbol, exchangeCode });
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
    // Pull all stock positions and dedupe by LISTING (`canonicalSymbol ??
    // ticker`) — the cache key. Deduping by the typed ticker instead kept ONE
    // listing per ticker string, so a second listing typed the same way (e.g.
    // `SHOP` → SHOP.TO next to `SHOP` → SHOP) was never refreshed and read the
    // first one's price (ADR-76 amendment). Every listing is its own entry.
    const positions = await this.prisma.position.findMany({
      where: { assetType: 'STOCK', deletedAt: null },
      select: { ticker: true, canonicalSymbol: true, currency: true },
    });

    // Within one listing, prefer a row that has a resolved canonicalSymbol: a
    // legacy row without one keys the same (its ticker IS the listing) but
    // routes and gates by currency alone. `ProvisionalCloseService` applies
    // the same preference, so its market-hours gate sees the same symbol.
    await this.dropForeignLegacyRecords(positions);

    const byListing = new Map<string, StockEntry>();
    for (const pos of positions) {
      const listing = stockListingSymbol(pos);
      const existing = byListing.get(listing);
      if (!existing || (!existing.canonicalSymbol && pos.canonicalSymbol)) {
        byListing.set(listing, {
          ticker: pos.ticker,
          canonicalSymbol: pos.canonicalSymbol,
          currency: pos.currency,
        });
      }
    }

    // Always refresh the stock benchmarks, regardless of whether any user holds
    // them — the open-positions benchmark window-end reads the live price. They
    // are bare US tickers (USD, no dot → Finnhub). Don't override a real
    // held-position row if a user happens to hold the same listing.
    for (const symbol of getStockBenchmarks()) {
      if (!byListing.has(symbol)) {
        byListing.set(symbol, {
          ticker: symbol,
          canonicalSymbol: symbol,
          currency: 'USD',
          exchangeCode: 'US',
        });
      }
    }

    // Stored venues for the dotted symbols (the only ones whose provider
    // routing the string can't fully decide — ADR-56); one indexed query for
    // the whole queue. A symbol with no StockAsset row keeps the heuristic.
    const dottedSymbols = Array.from(byListing.values())
      .filter((e) => e.exchangeCode == null && e.canonicalSymbol?.includes('.'))
      .map((e) => e.canonicalSymbol as string);
    if (dottedSymbols.length > 0) {
      const assets = await this.prisma.stockAsset.findMany({
        where: { canonicalSymbol: { in: dottedSymbols } },
        select: {
          canonicalSymbol: true,
          exchange: { select: { exchangeCode: true } },
        },
      });
      const venueBySymbol = new Map(
        assets.map((a) => [
          a.canonicalSymbol,
          a.exchange?.exchangeCode ?? null,
        ]),
      );
      for (const entry of byListing.values()) {
        if (entry.exchangeCode == null && entry.canonicalSymbol) {
          entry.exchangeCode = venueBySymbol.get(entry.canonicalSymbol) ?? null;
        }
      }
    }

    // Market-hours gating (design §5): only enqueue tickers whose market is
    // approximately open now. Closed-market tickers are re-evaluated on the
    // next rebuild (~every cycle), so they resume automatically when the
    // market opens. The session comes from the canonical symbol's exchange
    // suffix (quote currency is only the legacy-row fallback — ADR-55);
    // unresolvable listings err open (see market-hours.ts).
    const now = new Date();
    const all = Array.from(byListing.values());
    this.queue = all.filter((e) =>
      isStockMarketOpen(e.canonicalSymbol, e.currency, now),
    );
    this.totalTickersInCycle = this.queue.length;
    this.tickersRefreshedInCycle = 0;

    const skipped = all.length - this.queue.length;
    this.logger.log(
      `Stock queue rebuilt: ${this.queue.length} unique tickers to refresh` +
        (skipped > 0 ? ` (${skipped} skipped — market closed)` : ''),
    );
  }

  /**
   * Delete the pre-ADR-76-amendment records that may hold ANOTHER listing's
   * price under a key that is now a real listing's key.
   *
   * Before the amendment the key was the typed ticker, so `SHOP` → SHOP.TO
   * wrote SHOP.TO's CAD price to `price:STOCK:SHOP` — which is now the key of
   * the US listing `SHOP`. Such a record parses fine, so the read self-heal
   * (which only fills MISSING keys) would never replace it, and the US holder
   * would be valued in CAD until the next US session refresh. Deleting it makes
   * the key missing, and the self-heal then fetches the right listing.
   *
   * Only keys named after a typed ticker that differs from its own listing
   * can hold such a record, and only a record WITHOUT `listing` (the old
   * format) is deleted. A current-format record is always the right listing's
   * price, so this is safe to run on every rebuild, and it finds nothing once
   * the old records are gone (at most 7 days, their TTL) — it also covers a
   * Redis snapshot restored from before the amendment.
   *
   * Accepted residual: a record left by a position that was DELETED before
   * the deploy is not found here (the list holds live positions only). It is
   * replaced at that listing's next session refresh, and the provisional-close
   * writer refuses it regardless.
   */
  private async dropForeignLegacyRecords(
    positions: Array<{ ticker: string; canonicalSymbol: string | null }>,
  ): Promise<void> {
    const keys = [
      ...new Set(
        positions
          .filter((p) => p.canonicalSymbol && p.canonicalSymbol !== p.ticker)
          .map((p) => stockPriceCacheKey(p.ticker)),
      ),
    ];
    if (keys.length === 0) return;
    const raw = await this.redis.mget(keys);
    const legacy = keys.filter((_, i) => {
      const record = raw[i] === null ? null : parseCachedStockPrice(raw[i]);
      return record !== null && record.listing === null;
    });
    if (legacy.length === 0) return;
    await this.redis.del(legacy);
    this.logger.log(
      `Dropped ${legacy.length} pre-listing-key price record(s) that may hold another listing's price`,
    );
  }

  private async fetchAndCache(entry: StockEntry): Promise<void> {
    const querySymbol = stockListingSymbol(entry);
    const redisKey = stockPriceCacheKey(querySymbol);
    const provider: MarketDataProvider = usesFinnhubQuote(
      entry.canonicalSymbol,
      entry.exchangeCode,
    )
      ? this.finnhub
      : this.yahoo;
    const data = await provider.getQuote(querySymbol);
    const cached: StockPriceRecord = {
      ticker: querySymbol,
      listing: querySymbol,
      assetType: 'STOCK',
      price: data.price,
      open: data.open,
      high: data.high,
      low: data.low,
      previousClose: data.previousClose,
      change: data.change,
      changePercent: data.changePercent,
      // The live quote source carries no volume / trading-day. Written as an
      // explicit `null` (never 0 / '' — the never-fabricate rule); the record
      // type requires every field, so "absent" is always a deliberate null.
      volume: null,
      latestTradingDay: null,
      //
      // TWO distinct time facts, deliberately both kept (same split as
      // `FxRate.updatedAt` vs `providerAsOf`):
      //  - `updatedAt` — when WE last reached the provider. Drives "last
      //    fetched" display and the cache's own liveness.
      //  - `providerAsOf` — when the PROVIDER says the price was printed. This is
      //    the only honest vintage: a provider frozen on a stale print, or a
      //    fetch during a venue's padded pre-open, still refreshes `updatedAt`
      //    every 60s while `providerAsOf` correctly stays in the prior session.
      //    The provisional-close writer (ADR-76) dates its bar from this, so a
      //    price can never be dated forward past the session it was printed in.
      //    `null` when the provider supplied none — never fabricated.
      updatedAt: new Date().toISOString(),
      providerAsOf:
        data.timestamp == null
          ? null
          : new Date(data.timestamp * 1000).toISOString(),
    };
    await this.redis.set(
      redisKey,
      JSON.stringify(cached),
      STOCK_PRICE_CACHE_TTL_SECONDS,
    );
  }

  /**
   * The stored venue for a dotted canonical symbol — the one case the string
   * can't fully route (ADR-56: "MKC.V" is a NYSE class share, not TSX
   * Venture). Bare/absent symbols skip the query (US by convention). Runs on
   * the rare prime path (position create / cache self-heal), so one indexed
   * lookup is negligible; a missing row returns null and the caller falls
   * back to the string heuristic.
   */
  private async lookupVenue(
    canonicalSymbol?: string | null,
  ): Promise<string | null> {
    if (!canonicalSymbol?.includes('.')) return null;
    const asset = await this.prisma.stockAsset.findUnique({
      where: { canonicalSymbol },
      select: { exchange: { select: { exchangeCode: true } } },
    });
    return asset?.exchange?.exchangeCode ?? null;
  }
}
