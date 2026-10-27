import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { YahooProvider } from './providers/yahoo.provider';
import {
  FinnhubRateLimiterService,
  SLOT_FREES_WITHIN_MS,
} from './finnhub-rate-limiter.service';
import type { FinnhubSlot } from './finnhub-rate-limiter.service';
import { isQuoteFresh, onDemandStockQuoteKey } from './on-demand-quote';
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
import {
  STOCK_PRICE_HEALTH_TTL_SECONDS,
  describeFetchError,
  nextFailureRecord,
  parseStockPriceHealth,
  stockPriceHealthKey,
} from './stock-price-health';

/**
 * One listing the refresh loop owns. Exported as `TrackedStockListing` so the
 * stale-price alarm watches exactly the set this loop refreshes.
 */
interface StockEntry {
  ticker: string;
  canonicalSymbol?: string | null;
  currency?: string | null;
  /**
   * The listing's stored venue (`StockAsset.exchange.exchangeCode`), when
   * known — the authoritative Finnhub-vs-Yahoo router (see symbol-venue.ts: the string
   * alone cannot tell "MKC.V" NYSE class share from a TSX Venture listing).
   * Absent → `usesFinnhubQuote` falls back to the string heuristic.
   */
  exchangeCode?: string | null;
}

export type TrackedStockListing = StockEntry;

/**
 * A snapshot of the refresh loop's own state, for the stale-price alarm email
 *. It tells "never attempted" cases apart: a loop that is stuck in one
 * tick, a long queue that is still draining, or a missing Finnhub key.
 */
export interface StockRefreshHeartbeat {
  /** When the last full cycle (queue drained) finished; `null` = none since boot. */
  lastCycleCompletedAt: Date | null;
  /** When the tick that is running now started; `null` = no tick running. */
  tickStartedAt: Date | null;
  /** Listings still waiting in the current cycle. */
  queueLength: number;
  /** Listings the current cycle started with. */
  cycleSize: number;
  finnhubConfigured: boolean;
}

const MAX_CONCURRENT_REFRESHES = 5;
// Deferred first run: let the app finish booting (bind the port) before the
// initial refresh — same pattern as BackfillService / StockAssetBackfillService.
const FIRST_RUN_DELAY_MS = 30_000;
/** How often the refresh loop runs. Also the shortest gap between two
 * dashboard self-heal tries for one listing (`MarketDataService`): trying more
 * often than the loop runs would not get a price sooner. */
export const STOCK_REFRESH_INTERVAL_MS = 60_000;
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

/**
 * How a cache prime gets its Finnhub slot. The caller decides:
 *  - `interactive`: a user is waiting for the answer (`POST /positions`).
 *    Never waits.
 *  - `priority`: a price we do not have yet, no user waiting. Never waits
 *    either (the dashboard self-heal: the next dashboard load tries again).
 *  - `priority-wait`: like `priority`, but waits in line for a slot (the import
 *    commit, which primes each new stock once and has no later retry).
 */
export type PrimeLane = 'interactive' | 'priority' | 'priority-wait';

/** What `checkListingForNewPosition` found. `QUOTE_REUSED` = a fresh on-demand
 * quote proved the symbol is real, so no provider call was made; the caller
 * must pass the record to `cacheQuoteForNewPosition` once the position is
 * saved. */
export type NewListingCheck =
  | { outcome: PrimeCacheOutcome }
  | { outcome: 'QUOTE_REUSED'; listing: string; record: StockPriceRecord };

/** What an on-demand quote fetch came back with (`fetchQuoteOnDemand`). */
export type OnDemandStockQuote =
  | { status: 'OK'; record: StockPriceRecord }
  | { status: 'RATE_LIMITED' } // Finnhub rate limit exhausted
  | { status: 'FETCH_ERROR' } // provider or network error (not an unknown symbol)
  | { status: 'NOT_CONFIGURED' }; // US listing, and the Finnhub key is missing

@Injectable()
export class StockRefreshService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StockRefreshService.name);
  private queue: StockEntry[] = [];
  private isProcessing = false;
  private totalTickersInCycle = 0;
  private tickersRefreshedInCycle = 0;
  private lastCycleCompletedAt: Date | null = null;
  private tickStartedAt: Date | null = null;
  // Stops a running round when the app shuts down. A round can now last
  // several minutes (it waits for free Finnhub slots), so it must not keep
  // calling Finnhub and Redis while Nest closes them.
  private readonly shutdown = new AbortController();
  private readonly inFlightPrime = new Map<
    string,
    Promise<PrimeCacheOutcome>
  >();
  private readonly inFlightOnDemand = new Map<
    string,
    Promise<OnDemandStockQuote>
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

  onModuleDestroy() {
    this.shutdown.abort();
  }

  @Interval(STOCK_REFRESH_INTERVAL_MS)
  async handleInterval() {
    await this.tick();
  }

  async tick() {
    if (this.isProcessing) {
      this.logger.debug('Previous tick still running — skipping');
      return;
    }

    this.isProcessing = true;
    this.tickStartedAt = new Date();
    try {
      if (this.queue.length === 0) {
        await this.rebuildQueue();
      }

      if (this.queue.length === 0) {
        // Nothing to refresh (every market closed) is a finished cycle, not a
        // stuck one — keep the heartbeat honest for the alarm.
        this.lastCycleCompletedAt = new Date();
        this.logger.debug('No stock tickers to refresh');
        return;
      }

      let fetched = 0;
      const inFlight = new Set<Promise<void>>();

      while (this.queue.length > 0) {
        if (this.shutdown.signal.aborted) break;

        // Wait for a free worker BEFORE taking a rate-limit slot, so a slot is
        // only taken right before its call is sent.
        if (inFlight.size >= MAX_CONCURRENT_REFRESHES) {
          await Promise.race(inFlight);
        }

        const entry = this.queue[0];
        const usesFinnhub = usesFinnhubQuote(
          entry.canonicalSymbol,
          entry.exchangeCode,
        );

        let slot: FinnhubSlot | null = null;
        if (usesFinnhub) {
          if (!this.finnhub.isConfigured) {
            // Drop US tickers silently this tick if Finnhub is unconfigured.
            this.queue.shift();
            continue;
          }
          slot = this.rateLimiter.tryConsume('live');
          if (!slot) {
            // Window full: wait for the next free slot and carry on in THIS
            // run. Stopping here would leave the rest to the next run, which
            // starts ~60 s after this one did — a few seconds BEFORE this run's
            // calls leave the window — so it would find the window still full
            // and lose a whole minute (2026-10-26 logs: a 3-minute round for 85
            // US tickers). While this run waits, the next interval sees
            // `isProcessing` and skips, so runs never overlap. The wait is
            // bounded by how long a call normally keeps counting; if no slot
            // frees even then (other lanes took them, or calls were slow to
            // finish), leave the rest for the next run, as before.
            this.logger.debug(
              `Finnhub window full — waiting for a slot (${this.queue.length} US tickers left this round)`,
            );
            slot = await this.rateLimiter.acquire(
              'live',
              SLOT_FREES_WITHIN_MS,
              this.shutdown.signal,
            );
            if (!slot && this.shutdown.signal.aborted) break;
          }
          if (!slot) {
            this.logger.warn(
              `Finnhub rate limit exhausted mid-tick — ${this.queue.length} US tickers deferred to next tick`,
            );
            break;
          }
        }

        // Nothing else touches the queue while a tick runs (`isProcessing`), so
        // the entry we took a slot for is still at the front.
        this.queue.shift();

        const task: Promise<void> = this.fetchAndCache(entry)
          .then(() => {
            fetched++;
            this.tickersRefreshedInCycle++;
          })
          .catch(async (error) => {
            if (error instanceof InvalidStockSymbolError) {
              this.logger.warn(
                `Skipping invalid ticker in refresh queue: ${stockListingSymbol(entry)}`,
              );
            } else {
              this.logger.error(
                `Failed to refresh STOCK:${stockListingSymbol(entry)}: ${describeFetchError(error)}`,
              );
            }
            await this.recordFailure(entry, usesFinnhub, error);
          })
          .finally(() => {
            // The call is over (answer or error): it now counts for 60 s more.
            slot?.release();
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
        this.lastCycleCompletedAt = new Date();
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
      this.tickStartedAt = null;
    }
  }

  /** See `StockRefreshHeartbeat`. */
  getHeartbeat(): StockRefreshHeartbeat {
    return {
      lastCycleCompletedAt: this.lastCycleCompletedAt,
      tickStartedAt: this.tickStartedAt,
      queueLength: this.queue.length,
      cycleSize: this.totalTickersInCycle,
      finnhubConfigured: this.finnhub.isConfigured,
    };
  }

  /**
   * Record one failed fetch in the listing's failure record. Only the
   * refresh loop calls this — not the on-demand prime, so a typo at position
   * creation never leaves a record for a listing nobody holds.
   *
   * Read-then-write without a lock: this is the only writer, and the loop
   * never fetches the same listing twice at once. The one overlap is a
   * successful on-demand prime deleting the record between our read and our
   * write; the record then survives with its old run start, so at worst one
   * run looks older than it is (the alarm still reports it once).
   *
   * Never throws: a failure here must not stop the tick.
   */
  private async recordFailure(
    entry: StockEntry,
    usesFinnhub: boolean,
    error: unknown,
  ): Promise<void> {
    const listing = stockListingSymbol(entry);
    try {
      const key = stockPriceHealthKey(listing);
      const existing = parseStockPriceHealth(await this.redis.get(key));
      const record = nextFailureRecord(
        existing,
        error,
        usesFinnhub ? 'FINNHUB' : 'YAHOO',
        new Date(),
      );
      await this.redis.set(
        key,
        JSON.stringify(record),
        STOCK_PRICE_HEALTH_TTL_SECONDS,
      );
    } catch (err) {
      this.logger.error(
        `Could not record the fetch failure of STOCK:${listing}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * The new-ticker check of `POST /positions`, run BEFORE the position is
   * saved. In order:
   *
   *  1. The shared `price:` key does not exist, and the user looked up this
   *     listing's price in the last few minutes (the add-position form does
   *     this when a symbol is picked) → reuse that on-demand quote. It came from
   *     the same provider call as a prime, so it already proves the symbol is
   *     real. No provider call. Nothing is written yet: the caller writes it
   *     with `cacheQuoteForNewPosition` only after the position is saved, so a
   *     failed create never leaves a price nobody refreshes (see
   *     `on-demand-quote.ts`).
   *  2. Otherwise → `primeCacheIfMissing` on the `interactive` lane. This also
   *     covers a shared key that exists but cannot be read: the prime rewrites
   *     it, where step 1's "write only if absent" could not.
   *
   * Throws InvalidStockSymbolError like `primeCacheIfMissing`.
   */
  async checkListingForNewPosition(
    ticker: string,
    canonicalSymbol?: string | null,
  ): Promise<NewListingCheck> {
    const listing = stockListingSymbol({ ticker, canonicalSymbol });
    const [shared, quoteRaw] = await Promise.all([
      this.redis.get(stockPriceCacheKey(listing)),
      this.redis.get(onDemandStockQuoteKey(listing)),
    ]);
    if (shared === null && quoteRaw !== null) {
      const record = parseCachedStockPrice(quoteRaw);
      if (
        record &&
        record.listing === listing &&
        isQuoteFresh(record.updatedAt)
      ) {
        return { outcome: 'QUOTE_REUSED', listing, record };
      }
    }
    return {
      outcome: await this.primeCacheIfMissing(
        ticker,
        canonicalSymbol,
        'interactive',
      ),
    };
  }

  /**
   * Write a reused on-demand quote to the shared `price:` cache, once its
   * position is saved. Safe because the listing is now HELD: the refresh loop
   * keeps it current from here, which is the only reason on-demand quotes are
   * normally kept out of the shared cache. Only if absent (`NX`), so a newer
   * price the loop wrote in the meantime is never replaced by this older one.
   *
   * Never throws (Redis errors are logged inside RedisService). If the write is
   * lost, the dashboard's missing-price self-heal fetches the price instead.
   */
  async cacheQuoteForNewPosition(
    listing: string,
    record: StockPriceRecord,
  ): Promise<void> {
    await this.redis.setMany(
      [
        {
          key: stockPriceCacheKey(listing),
          value: JSON.stringify(record),
          ttlSeconds: STOCK_PRICE_CACHE_TTL_SECONDS,
        },
      ],
      { onlyIfAbsent: true },
    );
    // Same as `fetchAndCache`: a good price ends any run of failures.
    void this.redis.del([stockPriceHealthKey(listing)]);
  }

  /**
   * Validate a stock ticker and write its price to Redis immediately. Used by
   * `checkListingForNewPosition` (before the position is saved), the import
   * commit and the dashboard's missing-price self-heal.
   *
   * `lane`: see `PrimeLane`. Calls for one listing on the same lane share one
   * fetch. Across lanes only one join is allowed: a dashboard self-heal
   * (`priority`) joins an import's `priority-wait` prime, because nobody waits
   * on the self-heal. The others must not join: a user's `POST /positions`
   * would wait behind the import's prime, and an import's prime joining a
   * self-heal would give up as soon as the self-heal found no free slot. The
   * cost: rarely, two calls fetch the same new listing at the same time.
   *
   * Routing: the stored venue decides Finnhub (US) vs Yahoo (everything
   * else) when known; otherwise the string heuristic — plain symbols
   * ("AAPL") and US class shares ("BRK.B") go to Finnhub, venue-suffixed
   * symbols ("2828.HK", "VOD.L") to Yahoo (see symbol-venue.ts). Finnhub's free tier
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
    canonicalSymbol: string | null | undefined,
    lane: PrimeLane,
  ): Promise<PrimeCacheOutcome> {
    // Coalesce concurrent calls for the same LISTING so two simultaneous
    // position creations don't both consume a rate-limit token and double-fetch
    // upstream. All callers share the same outcome (including thrown
    // InvalidStockSymbolError). Keyed on the listing, not the typed ticker:
    // `SHOP` → SHOP.TO and `SHOP` → SHOP are two fetches, not one.
    const listing = stockListingSymbol({ ticker, canonicalSymbol });
    const key = `${lane}|${listing}`;
    const existing =
      this.inFlightPrime.get(key) ??
      (lane === 'priority'
        ? this.inFlightPrime.get(`priority-wait|${listing}`)
        : undefined);
    if (existing) return existing;

    const promise = this.doPrimeCacheIfMissing(
      ticker,
      canonicalSymbol,
      lane,
    ).finally(() => {
      this.inFlightPrime.delete(key);
    });
    this.inFlightPrime.set(key, promise);
    return promise;
  }

  private async doPrimeCacheIfMissing(
    ticker: string,
    canonicalSymbol: string | null | undefined,
    lane: PrimeLane,
  ): Promise<PrimeCacheOutcome> {
    const redisKey = stockPriceCacheKey(
      stockListingSymbol({ ticker, canonicalSymbol }),
    );
    const isCached = async () => {
      const existing = await this.redis.get(redisKey);
      return existing !== null && parseCachedStockPrice(existing) !== null;
    };
    // "Present" must mean PARSEABLE, not merely "the key exists". The readers
    // treat an unparseable record as a miss; if this gate kept answering
    // ALREADY_CACHED for that same record, the two would disagree forever — the
    // reader falling through to a billed provider call on every request, the
    // writer refusing to repair, and the record surviving the full 7-day TTL
    // (which is re-applied on every write). Re-priming is the repair edge that
    // makes a corrupt record self-healing.
    if (await isCached()) return 'ALREADY_CACHED';

    const exchangeCode = await this.lookupVenue(canonicalSymbol);
    const usesFinnhub = usesFinnhubQuote(canonicalSymbol, exchangeCode);

    let slot: FinnhubSlot | null = null;
    if (usesFinnhub) {
      if (!this.finnhub.isConfigured) {
        this.logger.error(
          'CRITICAL: Finnhub is not configured — US stock positions cannot be validated or priced',
        );
        return 'NOT_CONFIGURED';
      }
      slot =
        lane === 'priority-wait'
          ? await this.rateLimiter.acquire(
              'priority',
              SLOT_FREES_WITHIN_MS,
              this.shutdown.signal,
            )
          : this.rateLimiter.tryConsume(lane);
      if (!slot) {
        // `interactive`: a user's new position is refused. `priority`: a
        // routine skip (the next dashboard load tries again). `priority-wait`:
        // the import's prime gave up (no slot in time, or shutdown).
        const message =
          lane === 'interactive'
            ? `Finnhub rate limit exhausted, cannot validate new US ticker ${ticker}`
            : lane === 'priority'
              ? `No free Finnhub priority slot; price self-heal for ${ticker} skipped`
              : `No Finnhub slot in time; post-import price prime for ${ticker} skipped`;
        if (lane === 'priority') this.logger.debug(message);
        else this.logger.warn(message);
        return 'RATE_LIMITED';
      }
    }

    try {
      // While we waited, the refresh loop may have written the price. Then
      // the call is not needed, and the unsent slot goes back at once.
      if (slot && lane === 'priority-wait' && (await isCached())) {
        slot.cancel();
        return 'ALREADY_CACHED';
      }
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
        `Failed immediate fetch for ${ticker}: ${describeFetchError(error)}`,
      );
      return 'FETCH_ERROR';
    } finally {
      slot?.release();
    }
  }

  /**
   * Fetch one listing's live quote for an interactive lookup — the
   * listing may be held by nobody. Same provider routing and Finnhub rate
   * limit as `primeCacheIfMissing`, with two differences: it always asks the
   * provider (the caller has already decided its cached copies are too old),
   * and it does NOT write the shared `price:` cache — see `on-demand-quote.ts`
   * for why. Concurrent calls for one listing share one provider call.
   *
   * Throws InvalidStockSymbolError when the provider does not know the symbol.
   */
  async fetchQuoteOnDemand(listing: string): Promise<OnDemandStockQuote> {
    const existing = this.inFlightOnDemand.get(listing);
    if (existing) return existing;

    const promise = this.doFetchQuoteOnDemand(listing).finally(() => {
      this.inFlightOnDemand.delete(listing);
    });
    this.inFlightOnDemand.set(listing, promise);
    return promise;
  }

  private async doFetchQuoteOnDemand(
    listing: string,
  ): Promise<OnDemandStockQuote> {
    let exchangeCode: string | null;
    try {
      exchangeCode = await this.lookupVenue(listing);
    } catch (error) {
      this.logger.error(
        `Failed venue lookup for on-demand quote of ${listing}: ${describeFetchError(error)}`,
      );
      return { status: 'FETCH_ERROR' };
    }
    let slot: FinnhubSlot | null = null;
    if (usesFinnhubQuote(listing, exchangeCode)) {
      if (!this.finnhub.isConfigured) return { status: 'NOT_CONFIGURED' };
      // `interactive`: a user is waiting for this price.
      slot = this.rateLimiter.tryConsume('interactive');
      if (!slot) {
        this.logger.warn(
          `Finnhub rate limit exhausted, cannot fetch on-demand quote for ${listing}`,
        );
        return { status: 'RATE_LIMITED' };
      }
    }

    try {
      const record = await this.fetchQuote({
        ticker: listing,
        canonicalSymbol: listing,
        exchangeCode,
      });
      return { status: 'OK', record };
    } catch (error) {
      if (error instanceof InvalidStockSymbolError) throw error;
      this.logger.error(
        `Failed on-demand quote fetch for ${listing}: ${describeFetchError(error)}`,
      );
      return { status: 'FETCH_ERROR' };
    } finally {
      slot?.release();
    }
  }

  /**
   * Every listing this loop refreshes when its market is open: held STOCK
   * positions deduped by listing, plus the stock benchmarks, with the stored
   * venue where the string cannot route alone. Before the market-hours filter.
   * The stale-price alarm reads this so it never watches a different
   * set from the one the loop refreshes.
   */
  async collectTrackedListings(): Promise<TrackedStockListing[]> {
    return this.buildTrackedListings(await this.findStockPositions());
  }

  private findStockPositions() {
    return this.prisma.position.findMany({
      where: { assetType: 'STOCK', deletedAt: null },
      select: { ticker: true, canonicalSymbol: true, currency: true },
    });
  }

  private async rebuildQueue(): Promise<void> {
    const positions = await this.findStockPositions();
    await this.dropForeignLegacyRecords(positions);
    const all = await this.buildTrackedListings(positions);

    // Market-hours gating (design §5): only enqueue tickers whose market is
    // approximately open now. Closed-market tickers are re-evaluated on the
    // next rebuild (~every cycle), so they resume automatically when the
    // market opens. The session comes from the canonical symbol's exchange
    // suffix (quote currency is only the legacy-row fallback);
    // unresolvable listings err open (see market-hours.ts).
    const now = new Date();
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

  private async buildTrackedListings(
    positions: Awaited<ReturnType<StockRefreshService['findStockPositions']>>,
  ): Promise<StockEntry[]> {
    // Dedupe by LISTING (`canonicalSymbol ?? ticker`) — the cache key.
    // Deduping by the typed ticker instead kept ONE listing per ticker
    // string, so a second listing typed the same way (e.g.
    // `SHOP` → SHOP.TO next to `SHOP` → SHOP) was never refreshed and read the
    // first one's price (ADR-76 amendment). Every listing is its own entry.
    // Within one listing, prefer a row that has a resolved canonicalSymbol: a
    // legacy row without one keys the same (its ticker IS the listing) but
    // routes and gates by currency alone. `ProvisionalCloseService` applies
    // the same preference, so its market-hours gate sees the same symbol.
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
    // routing the string can't fully decide — see symbol-venue.ts); one indexed query for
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

    return Array.from(byListing.values());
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
    const cached = await this.fetchQuote(entry);
    const querySymbol = stockListingSymbol(entry);
    await this.redis.set(
      stockPriceCacheKey(querySymbol),
      JSON.stringify(cached),
      STOCK_PRICE_CACHE_TTL_SECONDS,
    );
    // A success ends any run of failures. Not awaited: almost no
    // listing has a record, and this must not hold a fetch slot. Never
    // rejects (RedisService logs its own errors).
    void this.redis.del([stockPriceHealthKey(querySymbol)]);
  }

  /**
   * Ask the right provider (Finnhub for US, Yahoo for the rest) for one
   * listing's live quote, as a cache record. Writes nothing.
   */
  private async fetchQuote(entry: StockEntry): Promise<StockPriceRecord> {
    const querySymbol = stockListingSymbol(entry);
    const provider: MarketDataProvider = usesFinnhubQuote(
      entry.canonicalSymbol,
      entry.exchangeCode,
    )
      ? this.finnhub
      : this.yahoo;
    const data = await provider.getQuote(querySymbol);
    return {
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
  }

  /**
   * The stored venue for a dotted canonical symbol — the one case the string
   * can't fully route (see symbol-venue.ts: "MKC.V" is a NYSE class share, not TSX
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
