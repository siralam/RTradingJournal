import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  StockTickerData,
  CryptoTickerData,
  TickerData,
} from './dto/ticker-data.dto';
import { SymbolInfoDto } from './dto/symbol-info.dto';
import { FXRateResponseDto } from './dto/fx-rate-response.dto';
import {
  StockSymbolSearchResponseDto,
  StockSymbolSearchMatchDto,
} from './dto/stock-symbol-search.dto';
import { RedisService } from '../redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import {
  CoinGeckoProvider,
  CryptoAssetListEntry,
} from './providers/coingecko.provider';
import {
  FinnhubRateLimiterService,
  RateLimitLane,
} from './finnhub-rate-limiter.service';
import type { FinnhubSlot } from './finnhub-rate-limiter.service';
import {
  STOCK_REFRESH_INTERVAL_MS,
  StockRefreshService,
} from './stock-refresh.service';
import type { OnDemandStockQuote } from './stock-refresh.service';
import { InvalidStockSymbolError } from './errors/invalid-stock-symbol.error';
import {
  ON_DEMAND_QUOTE_FRESH_SECONDS,
  isQuoteFresh,
  onDemandCryptoQuoteKey,
  onDemandStockQuoteKey,
} from './on-demand-quote';
import { timeSpan } from '../common/request-spans';
import { CryptoRefreshService } from './crypto-refresh.service';
import { isStockLikeType } from './stock-symbol-types';
import {
  serializeDecimal,
  percentToFraction,
  Decimal,
} from '../common/decimal';
import { exchangeCodeFromSymbol } from '../common/symbol';
import { isUsClassShareSymbol } from './symbol-venue';
// The live stock record shape is owned by `stock-price-cache.ts` — it used to
// be re-declared here, in the writer, and in the reconcile listener, kept
// aligned only by a comment. A field this side does not know about reads as
// absent rather than as an error, so the shared parser (never a cast) is the
// only real guard.
import {
  parseCachedStockPrice,
  stockListingSymbol,
  stockPriceCacheKey,
} from './stock-price-cache';
import type { StockPriceRecord } from './stock-price-cache';

interface CachedCryptoPrice {
  ticker: string;
  price?: number;
  // Trailing-24h percent change (CoinGecko usd_24h_change, e.g. 2.53 = 2.53%).
  // Null when omitted. Crypto has no absolute-change figure from the provider.
  changePercent?: number | null;
  updatedAt?: string;
}

interface CachedBatchPrice {
  price?: number;
  change?: number | null;
  changePercent?: number | null;
}

/**
 * Per-ticker market snapshot read from the Redis price cache: the live price
 * plus the provider's absolute + percent change, as raw numbers for internal
 * Decimal math (the open-positions / NAV pass).
 *
 * `change` / `changePercent` are null when the provider did not supply them —
 * never 0 (0 is a real, meaningful change). `change` is always null for CRYPTO
 * (CoinGecko exposes only the percent; never derived). `changePercent` is the
 * percent figure (e.g. 0.95 = 0.95%); the consumer converts it to a fraction.
 *
 * Change-window semantics differ by asset type — STOCK is "current price vs
 * previous official close", CRYPTO is a rolling trailing-24h change — so callers
 * must label it per asset type. price/change/changePercent come from the same
 * cached snapshot (one Redis write), so they can never be mismatched.
 */
export interface PriceDetail {
  price: number;
  change: number | null;
  changePercent: number | null;
}

interface CachedSymbolInfo {
  exchange: string;
  currency: string;
}

interface ExchangeRateApiResponse {
  result?: string;
  base_code?: string;
  rates?: Record<string, number>;
  /**
   * When the provider published this quote set. The open-access endpoint
   * republishes roughly DAILY, so this can be ~24h behind the moment we fetch
   * — which makes it, not our fetch time, the honest answer to "how old is
   * this rate".
   */
  time_last_update_unix?: number;
}

const REDIS_PRICE_PREFIX = 'price:';

/** The identifying fields of a live-price cache entry. */
export interface PriceKeyParts {
  assetType: 'STOCK' | 'CRYPTO';
  ticker: string;
  cryptoAssetId?: string;
  canonicalSymbol?: string | null;
}

/**
 * The per-asset-type key suffix, in ONE place. CRYPTO keys on the internal
 * asset id (duplicate symbols across chains must not collide, ADR-23); STOCK
 * keys on the LISTING (`canonicalSymbol ?? ticker`), never the typed ticker —
 * two listings typed the same way must not share one price (ADR-76
 * amendment). Both the price key and its negative-cache twin derive from
 * this, so the two can never drift apart and orphan a marker against a key it
 * no longer matches.
 */
function priceKeySuffix(entry: PriceKeyParts): string {
  if (entry.assetType === 'CRYPTO') return entry.cryptoAssetId ?? entry.ticker;
  return stockListingSymbol(entry);
}

/**
 * How a resolved price is keyed in the map {@link MarketDataService.getBatchPriceDetails}
 * returns. Same rule as the suffix: STOCK → listing symbol, CRYPTO →
 * cryptoAssetId. Exported so a caller looks its price up by the exact key the
 * map was filled with, instead of re-deriving the rule and drifting from it.
 */
export function priceResultKey(entry: PriceKeyParts): string {
  return priceKeySuffix(entry);
}

@Injectable()
export class MarketDataService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MarketDataService.name);

  /**
   * In-flight provider fetches, keyed by base currency — see
   * {@link getFXRates}. Entries are always removed in a `finally`, so a
   * failure can never pin a rejected promise for later callers to re-await.
   */
  private readonly inFlightFxFetch = new Map<
    string,
    Promise<FXRateResponseDto>
  >();

  /**
   * Per-base "don't bother until" instant, set after a failed provider fetch.
   * See {@link MarketDataService.FX_FETCH_BACKOFF_MS}.
   */
  private readonly fxFetchBackoffUntil = new Map<string, number>();

  /**
   * When the dashboard self-heal may next try each stock listing (epoch ms),
   * keyed by the listing's price key. Without it, a stock that keeps failing
   * would cost a Finnhub call on every dashboard load. Entries are removed
   * once their time has passed, so the map only holds listings tried in the
   * last few minutes.
   */
  private readonly selfHealNextTryAt = new Map<string, number>();

  private static readonly SYMBOL_INFO_REDIS_PREFIX = 'symbol_info:';
  private static readonly SYMBOL_INFO_TTL = 30 * 24 * 60 * 60; // 30 days
  /**
   * Negative cache for the live-price poll. The value is the epoch-ms instant
   * the ticker FIRST failed to resolve, preserved across rewrites.
   *
   * Rejected: a shorter `PRICE_POLL_TIMEOUT_MS` (it would hurt the real
   * cold-cache case, which needs ~1-2s); a permanent "delisted" flag on the
   * position (a product decision about the user's data, not a cache concern).
   * Accepted: with Redis unreadable the marker set is empty, so every ticker is
   * waited for again (the old, slower, still-correct behaviour).
   *
   * The elapsed time is the whole point. "The poll expired" is a latency fact,
   * not a data fact: a rate-limited prime, a provider cooldown, or a mass-cold
   * cache after a Redis restart all look identical to a delisted symbol at the
   * moment the deadline passes. Skipping the wait on the FIRST failure would
   * therefore convert "slow but recoverable" into a gap — and on
   * `/portfolio/nav`, which fails loud, into a 503 where the old code returned
   * a slow 200. Only a ticker that has been failing for longer than
   * {@link PRICE_MISS_CHRONIC_AFTER_MS} — far longer than any legitimate prime
   * — stops being waited for.
   *
   * Skipping the wait never blocks recovery, because the poll only ever READS:
   * the price key is written by the background self-heal primes, which still
   * fire for skipped tickers. So the marker is renewed while a ticker keeps
   * failing (no need to re-pay the poll to rediscover a dead symbol), and
   * recovery arrives through the price key instead.
   *
   * The TTL is deliberately SHORT, because it is what ties a marker's lifetime
   * to the condition it describes. A marker is only renewed on a request where
   * the ticker is still missing, so once a ticker recovers its marker simply
   * lapses. With a long TTL it would instead outlive the failure: one
   * whole-batch hiccup (a transient `mget` error returns all-nulls) stamps
   * every held ticker, and an hour later any of them that legitimately went
   * cold would be judged chronic on its FIRST miss and denied its poll —
   * reintroducing the slow-200-becomes-503 regression by another route.
   */
  private static readonly PRICE_MISS_PREFIX = 'price_miss:';
  private static readonly PRICE_MISS_TTL = 15 * 60; // 15 minutes
  /**
   * How long a ticker must have been failing before we stop waiting for it.
   * Generous on purpose: the Finnhub limiter queue and the CoinGecko
   * post-failure cooldown (~1 min) are both well inside it, so a genuinely
   * cold ticker keeps its full poll and only a chronic one is written off.
   */
  private static readonly PRICE_MISS_CHRONIC_AFTER_MS = 5 * 60 * 1000;
  /**
   * How often the dashboard self-heal re-tries a stock that has been failing
   * for at least PRICE_MISS_CHRONIC_AFTER_MS. The same length on purpose: a
   * listing that failed for that long is unlikely to work sooner, and a
   * shorter gap would cost a provider call per minute per dead symbol. It is
   * its own name because it answers a different question; change it alone if
   * needed.
   */
  private static readonly CHRONIC_SELF_HEAL_RETRY_MS =
    MarketDataService.PRICE_MISS_CHRONIC_AFTER_MS;

  private static readonly FX_RATES_REDIS_PREFIX = 'fx_rates:';
  static readonly FX_RATES_TTL = 15 * 60; // 15 minutes
  /**
   * How old a last-known-good FX rate may be before it stops being served at
   * all. 24h is chosen against the provider's own cadence: open.er-api.com's
   * free tier republishes roughly daily, so within a day the stored rate is
   * often the same number the live call would return. Past that we are
   * guessing, and an honest gap beats a plausible-looking wrong NAV
   * (convention 14).
   */
  private static readonly FX_RATES_MAX_STALE_MS = 24 * 60 * 60 * 1000;
  /**
   * How long the provider must have been unreachable before last-known-good
   * rates are served at all — i.e. what makes an outage "sustained".
   *
   * Derived from the cache TTL rather than restated, but it is a SEPARATE,
   * independent clock: `RedisService.get` returns null for a broken Redis just
   * as it does for an expired key, so "the key was missing" cannot by itself
   * distinguish a 15-minute outage from a one-second blip while Redis is down.
   * `FxRate.updatedAt` is written on every successful fetch, so the newest row
   * IS a durable record of last provider contact — restart-proof and immune to
   * cache state.
   */
  private static readonly FX_SUSTAINED_OUTAGE_MS =
    MarketDataService.FX_RATES_TTL * 1000;
  /**
   * After a failed fetch, skip the provider for this long and go straight to
   * the fallback. Without it, a sustained outage makes EVERY request pay the
   * full 10s timeout — the degraded path would be far slower than the cliff
   * this whole change set exists to remove. Mirrors the crypto self-heal's
   * `PRIME_FAILURE_COOLDOWN_MS`.
   *
   * Matched to `FxRefreshService`'s tick interval on purpose: the tick is THE
   * recovery probe (it bypasses this backoff and clears it on success), so the
   * read path has no reason to probe as well. A shorter backoff would simply
   * re-arm a doomed 10s fetch on a user's critical path between ticks —
   * exactly the cost this exists to remove, at a fraction of the frequency.
   */
  private static readonly FX_FETCH_BACKOFF_MS = 5 * 60_000;
  /**
   * Rows from one `syncFxRatesToDb` batch share a single `NOW()`. Anything
   * older than the newest row by more than this is an ORPHAN — a currency the
   * provider stopped returning, whose `updatedAt` is frozen forever. Such rows
   * must be excluded rather than allowed to drag the freshness check down,
   * which would silently disable the fallback for that base permanently.
   */
  private static readonly FX_BATCH_WINDOW_MS = 60_000;
  // Bounds the on-demand ExchangeRate-API fetch. This call sits on the
  // /portfolio/nav cache-miss path and inside the recurring-FX generator's
  // per-template $transaction, both of which assume it is brief — a hung
  // provider must fail fast (FX_RATES_UNAVAILABLE / deferred tick) instead
  // of stalling a dashboard load or holding the transaction's DB connection
  // for minutes.
  private static readonly FX_RATES_FETCH_TIMEOUT_MS = 10_000;
  private static readonly STOCK_SEARCH_REDIS_PREFIX = 'stock_search:';
  private static readonly STOCK_SEARCH_TTL = 24 * 60 * 60; // 24 hours
  // Max rows the DB fallback returns when Finnhub is unavailable. Bounded so a
  // broad query (e.g. a 1-char prefix) can't return the whole table; truncation
  // is logged (never silent). Generous vs a typical picker — the common case
  // (a full ticker) matches only a handful of rows.
  private static readonly STOCK_SEARCH_DB_FALLBACK_LIMIT = 25;
  // Boot hydration: warm the (query-keyed) search cache from the DB on a cold
  // start. Bounded so boot stays cheap; the most-recently-updated rows win and
  // anything dropped is logged. Deferred so Redis is connected + boot isn't
  // blocked, and early enough to beat most user traffic.
  private static readonly STOCK_SEARCH_HYDRATION_LIMIT = 5000;
  private static readonly STOCK_SEARCH_HYDRATION_DELAY_MS = 10_000;

  constructor(
    private readonly redisService: RedisService,
    private readonly finnhub: FinnhubProvider,
    private readonly coingecko: CoinGeckoProvider,
    private readonly prisma: PrismaService,
    private readonly rateLimiter: FinnhubRateLimiterService,
    private readonly stockRefresh: StockRefreshService,
    private readonly cryptoRefresh: CryptoRefreshService,
  ) {}

  onApplicationBootstrap(): void {
    // Warm the stock-search cache from the DB after a cold start. Deferred (so
    // Redis is connected + boot isn't blocked) and fire-and-forget / best-effort.
    const timer = setTimeout(() => {
      void this.hydrateStockSearchCacheFromDb().catch((err) =>
        this.logger.error(
          `Stock-search hydration failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }, MarketDataService.STOCK_SEARCH_HYDRATION_DELAY_MS);
    // Don't let this one-shot warm-up timer keep the event loop alive at shutdown.
    timer.unref();
  }

  /**
   * One stock listing's live quote, for an interactive lookup (the listing
   * may be held by nobody). `ticker` is the LISTING symbol.
   *
   * Three steps, and a price is served only when it was fetched inside the
   * on-demand window (`on-demand-quote.ts`):
   *  1. the shared live cache, kept fresh for held listings by the refresh loop;
   *  2. the on-demand cache, from an earlier lookup of the same listing;
   *  3. the provider, whose answer goes to the on-demand cache.
   *
   * When the provider cannot answer, this is a 503 — never an older record:
   * its age is unknown to the caller, who would show it as a live price.
   */
  async getStockTickerData(ticker: string): Promise<StockTickerData> {
    // Parsed, never cast: a record that cannot be parsed is treated as a miss
    // and falls through, instead of throwing out of this request path.
    const shared = await this.readFreshStockQuote(stockPriceCacheKey(ticker));
    if (shared) return this.toStockTickerData(shared);

    const onDemandKey = onDemandStockQuoteKey(ticker);
    const kept = await this.readFreshStockQuote(onDemandKey);
    if (kept) return this.toStockTickerData(kept);

    let outcome: OnDemandStockQuote;
    try {
      outcome = await this.stockRefresh.fetchQuoteOnDemand(ticker);
    } catch (error) {
      if (error instanceof InvalidStockSymbolError) {
        throw new NotFoundException({
          errorCode: 'STOCK_SYMBOL_NOT_FOUND',
          message: 'No stock was found for this symbol.',
        });
      }
      throw error;
    }

    if (outcome.status === 'RATE_LIMITED') {
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Stock price is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }
    if (outcome.status !== 'OK') {
      throw new ServiceUnavailableException({
        errorCode: 'PRICE_DATA_UNAVAILABLE',
        tickers: [ticker],
        message: 'Price data is not available right now. Please retry shortly.',
      });
    }

    await this.redisService.set(
      onDemandKey,
      JSON.stringify(outcome.record),
      ON_DEMAND_QUOTE_FRESH_SECONDS,
    );
    return this.toStockTickerData(outcome.record);
  }

  /** The stock record under `key`, or `null` when it is missing, unreadable
   * or was fetched too long ago to serve as a live price. */
  private async readFreshStockQuote(
    key: string,
  ): Promise<StockPriceRecord | null> {
    const raw = await this.redisService.get(key);
    const record = raw ? parseCachedStockPrice(raw) : null;
    return record && isQuoteFresh(record.updatedAt) ? record : null;
  }

  private toStockTickerData(data: StockPriceRecord): StockTickerData {
    return {
      ticker: data.ticker,
      assetType: 'STOCK',
      // Money fields as decimal strings (convention #9); null (not 0) when
      // the field is genuinely absent — 0 is a real price, not "unknown".
      open: this.toDecimalString(data.open),
      high: this.toDecimalString(data.high),
      low: this.toDecimalString(data.low),
      price: this.toDecimalString(data.price),
      volume: data.volume,
      latestTradingDay: data.latestTradingDay,
      previousClose: this.toDecimalString(data.previousClose),
      // changePercent is a fraction ("0.0095" = 0.95%).
      change: this.toDecimalString(data.change),
      changePercent: this.toFractionString(data.changePercent),
    };
  }

  /**
   * One crypto asset's live quote, for an interactive lookup (the asset may be
   * held by nobody). Same three steps and the same "503, never an
   * older record" rule as `getStockTickerData`. Requires cryptoAssetId because
   * crypto tickers are not globally unique. The `ticker` in the answer is the
   * caller's own path value, never one read back from the on-demand record:
   * that record is keyed by the asset id alone, so a stored label would be
   * whatever the first caller typed.
   */
  async getCryptoTickerData(
    ticker: string,
    cryptoAssetId: string,
  ): Promise<CryptoTickerData> {
    if (!cryptoAssetId) {
      throw new BadRequestException({
        errorCode: 'MISSING_CRYPTO_ASSET_ID',
        message: 'CRYPTO ticker lookups require cryptoAssetId.',
      });
    }

    const shared = await this.readFreshCryptoQuote(
      `${REDIS_PRICE_PREFIX}CRYPTO:${cryptoAssetId}`,
    );
    if (shared) return this.toCryptoTickerData(shared);

    // The on-demand record is keyed by the asset id alone, and the `ticker`
    // here is only what THIS caller typed in the path. So it is never read
    // back from the record: each caller gets its own, not an earlier one's.
    const onDemandKey = onDemandCryptoQuoteKey(cryptoAssetId);
    const kept = await this.readFreshCryptoQuote(onDemandKey);
    if (kept) return this.toCryptoTickerData({ ...kept, ticker });

    const quote = await this.cryptoRefresh.fetchQuoteOnDemand(cryptoAssetId);
    if (!quote) {
      throw new ServiceUnavailableException({
        errorCode: 'PRICE_DATA_UNAVAILABLE',
        tickers: [ticker],
        message: 'Price data is not available right now. Please retry shortly.',
      });
    }

    const record: CachedCryptoPrice = {
      ticker,
      price: quote.price,
      changePercent: quote.change24h,
      updatedAt: new Date().toISOString(),
    };
    await this.redisService.set(
      onDemandKey,
      JSON.stringify(record),
      ON_DEMAND_QUOTE_FRESH_SECONDS,
    );
    return this.toCryptoTickerData(record);
  }

  /** The crypto record under `key`, or `null` when it is missing, unreadable,
   * has no price, or was fetched too long ago to serve as a live price. */
  private async readFreshCryptoQuote(
    key: string,
  ): Promise<CachedCryptoPrice | null> {
    const raw = await this.redisService.get(key);
    if (!raw) return null;
    let record: CachedCryptoPrice;
    try {
      record = JSON.parse(raw) as CachedCryptoPrice;
    } catch {
      return null;
    }
    return typeof record?.price === 'number' && isQuoteFresh(record.updatedAt)
      ? record
      : null;
  }

  private toCryptoTickerData(data: CachedCryptoPrice): CryptoTickerData {
    return {
      ticker: data.ticker,
      assetType: 'CRYPTO',
      // name / bidPrice / askPrice are not in the crypto price cache — null,
      // never a fabricated '' or 0. (Structurally always null here; candidate
      // for removal once no client depends on the keys.)
      name: null,
      price: this.toDecimalString(data.price ?? null),
      bidPrice: null,
      askPrice: null,
      lastRefreshed: data.updatedAt ?? null,
      // Trailing-24h change as a decimal-string fraction ("0.0253" = 2.53%);
      // null when the provider did not supply it — never fabricated as 0.
      changePercent: this.toFractionString(data.changePercent ?? null),
    };
  }

  /**
   * Get ticker data based on asset type
   */
  async getTickerData(
    assetType: 'STOCK' | 'CRYPTO',
    ticker: string,
    cryptoAssetId?: string,
  ): Promise<TickerData> {
    if (assetType === 'CRYPTO') {
      if (!cryptoAssetId) {
        throw new BadRequestException({
          errorCode: 'MISSING_CRYPTO_ASSET_ID',
          message: 'CRYPTO ticker lookups require cryptoAssetId.',
        });
      }
      return this.getCryptoTickerData(ticker, cryptoAssetId);
    }
    return this.getStockTickerData(ticker);
  }

  /**
   * Get prices + numeric change figures for multiple tickers — reads
   * exclusively from Redis. StockRefreshService and CryptoRefreshService keep
   * Redis warm in the background.
   *
   * For CRYPTO entries, `cryptoAssetId` is required and the Redis key is
   * `price:CRYPTO:{cryptoAssetId}`.
   *
   * When timeoutMs > 0, polls Redis for missing tickers up to that duration
   * (the fire-and-forget self-heal primes below typically land within the
   * window, so a cold cache resolves without an error). Tickers still missing
   * at the deadline follow `onMissing`:
   *   - 'throw' (default): ServiceUnavailableException with errorCode
   *     'PRICE_DATA_UNAVAILABLE' so callers never silently receive 0 prices.
   *   - 'omit': the missing keys are simply absent from the returned map —
   *     for callers that surface the gap structurally themselves (the
   *     open-positions list nulls the affected fields instead of failing the
   *     whole request; the metrics path re-checks completeness and throws).
   *
   * Returns raw numbers (`PriceDetail`); consumers (the open-positions / NAV
   * pass, and `getLiveBenchmarkPricesByKey`) do their own Decimal math and
   * wire-serialization. The percent is the raw figure (0.95 = 0.95%), converted
   * to a fraction by the consumer.
   */
  async getBatchPriceDetails(
    tickers: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }>,
    timeoutMs = 0,
    onMissing: 'throw' | 'omit' = 'throw',
  ): Promise<Record<string, PriceDetail>> {
    return this.resolveBatchPriceDetails(tickers, timeoutMs, onMissing);
  }

  /**
   * Live prices for a set of **benchmark** symbols, keyed exactly the way
   * {@link getBatchPriceDetails} keys its result (STOCK → listing symbol, CRYPTO →
   * cryptoAssetId). The single source of truth for "live benchmark price by
   * resolved key", shared by the per-position window-end
   * (`BenchmarkPriceService`) and the performance-chart live terminal
   * (`BenchmarkHistoryService`) — the two callers encode the same
   * keying/float→Decimal invariant, so it lives here once (one invariant, two
   * readers).
   *
   * Benchmark stocks are bare US tickers (`canonicalSymbol === ticker`).
   * `timeoutMs = 0` → a non-blocking Redis read: a missing price is simply
   * absent from the returned map (never a 503), so a reference indicator never
   * breaks its caller. Returns a `Map<resolvedKey, Decimal>` the caller composes
   * however it likes (value-returning, caller-agnostic).
   */
  async getLiveBenchmarkPricesByKey(
    stockSymbols: Iterable<string>,
    cryptoAssetIdBySymbol: ReadonlyMap<string, string>,
  ): Promise<Map<string, Decimal>> {
    const entries: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }> = [];
    for (const symbol of stockSymbols) {
      entries.push({
        assetType: 'STOCK',
        ticker: symbol,
        canonicalSymbol: symbol,
      });
    }
    for (const [symbol, assetId] of cryptoAssetIdBySymbol) {
      entries.push({
        assetType: 'CRYPTO',
        ticker: symbol,
        cryptoAssetId: assetId,
      });
    }

    const live = new Map<string, Decimal>();
    if (entries.length === 0) return live;

    const details = await this.getBatchPriceDetails(entries, 0);
    for (const [key, detail] of Object.entries(details)) {
      live.set(key, new Decimal(detail.price));
    }
    return live;
  }

  /**
   * Serialize an absolute provider number as a decimal string (wire contract).
   * Null stays null — never coerced to 0. Used by the single-ticker DTO egress.
   */
  private toDecimalString(value: number | null): string | null {
    return value != null ? serializeDecimal(new Decimal(value)) : null;
  }

  /**
   * Convert a provider percent figure (e.g. 0.95 = 0.95%) to a decimal-string
   * fraction (→ "0.0095"). Null stays null — never coerced to 0.
   */
  private toFractionString(percent: number | null): string | null {
    return percent != null
      ? serializeDecimal(percentToFraction(new Decimal(percent)))
      : null;
  }

  /**
   * Parse a cached price payload into a PriceDetail (provider numbers). Returns
   * null when the payload has no usable price so the caller treats the ticker as
   * still missing (preserving the existing "omit / poll / throw" semantics).
   */
  private parsePriceDetail(cached: string): PriceDetail | null {
    const data = JSON.parse(cached) as CachedBatchPrice;
    if (data.price == null) return null;
    return {
      price: data.price,
      change: data.change ?? null,
      changePercent: data.changePercent ?? null,
    };
  }

  /**
   * Read a batch of price keys in ONE round-trip and fill `prices` with what
   * resolved. Returns the entries still missing, preserving input order.
   *
   * A malformed payload counts as missing, exactly like an absent key — the
   * caller's omit/poll/throw semantics then treat it as a gap rather than
   * letting a half-parsed price into NAV.
   *
   * One MGET for the whole set, not one GET per holding (a round trip each, on
   * both dashboard endpoints, on every refresh).
   *
   * Deliberate deviation from the value-returning-helper preference in
   * `.agent/rules/technical-best-practises.md`: it fills the caller's `prices`
   * in place rather than returning what it found. The poll calls this once per
   * round against a shrinking set, and accumulating into one map is what makes
   * "keep only what is still missing" a single expression instead of a merge
   * at every call site.
   */
  private async readCachedPrices<
    T extends {
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
    },
  >(
    entries: T[],
    redisKeyFor: (e: T) => string,
    resultKeyFor: (e: T) => string,
    prices: Record<string, PriceDetail>,
  ): Promise<T[]> {
    if (entries.length === 0) return [];
    const cached = await this.redisService.mget(entries.map(redisKeyFor));
    const missing: T[] = [];
    entries.forEach((entry, i) => {
      const raw = cached[i];
      let detail: PriceDetail | null = null;
      if (raw !== null) {
        try {
          detail = this.parsePriceDetail(raw);
        } catch (error) {
          this.logger.error(
            `Failed to parse cached price for ${entry.ticker}:`,
            error,
          );
        }
      }
      if (detail) prices[resultKeyFor(entry)] = detail;
      else missing.push(entry);
    });
    return missing;
  }

  /**
   * When each of these tickers FIRST failed to resolve (epoch ms), for those
   * that carry a marker. Best effort: an unavailable Redis or an unparseable
   * value yields no entry, i.e. we fall back to waiting — degrading to the
   * pre-change behaviour rather than to a wrong answer.
   */
  private async readMissMarkers<T extends PriceKeyParts>(
    entries: T[],
  ): Promise<Map<string, number>> {
    const firstFailedAt = new Map<string, number>();
    if (entries.length === 0) return firstFailedAt;
    const found = await this.redisService.mget(
      entries.map((e) => this.missMarkerKey(e)),
    );
    entries.forEach((entry, i) => {
      const raw = found[i];
      if (raw === null) return;
      const parsed = Number(raw);
      // A non-numeric value is a marker from before this format, or a corrupt
      // one. Treat it as absent rather than as "failing since epoch 0", which
      // would instantly make the ticker chronic.
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      firstFailedAt.set(this.missMarkerKey(entry), parsed);
    });
    return firstFailedAt;
  }

  /**
   * Record (or renew) "this ticker is not resolving", preserving the ORIGINAL
   * first-failure instant — that elapsed time is what separates a chronic
   * symbol from a merely slow one, so a rewrite must never reset it.
   */
  private async writeMissMarkers<T extends PriceKeyParts>(
    entries: T[],
    firstFailedAt: Map<string, number>,
    now: number,
  ): Promise<void> {
    if (entries.length === 0) return;
    await this.redisService.setMany(
      entries.map((e) => ({
        key: this.missMarkerKey(e),
        value: String(firstFailedAt.get(this.missMarkerKey(e)) ?? now),
        ttlSeconds: MarketDataService.PRICE_MISS_TTL,
      })),
    );
  }

  private missMarkerKey(entry: PriceKeyParts): string {
    return `${MarketDataService.PRICE_MISS_PREFIX}${entry.assetType}:${priceKeySuffix(entry)}`;
  }

  private async resolveBatchPriceDetails(
    tickers: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }>,
    timeoutMs = 0,
    onMissing: 'throw' | 'omit' = 'throw',
  ): Promise<Record<string, PriceDetail>> {
    const prices: Record<string, PriceDetail> = {};
    let missingTickers = [...tickers];

    for (const entry of tickers) {
      if (entry.assetType === 'CRYPTO' && !entry.cryptoAssetId) {
        throw new BadRequestException({
          errorCode: 'MISSING_CRYPTO_ASSET_ID',
          ticker: entry.ticker,
          message: 'CRYPTO price lookups require cryptoAssetId.',
        });
      }
    }

    const redisKeyFor = (entry: PriceKeyParts) =>
      `${REDIS_PRICE_PREFIX}${entry.assetType}:${priceKeySuffix(entry)}`;
    const resultKeyFor = priceResultKey;

    // First pass — ONE batched read. This is the hot path for
    // `GET /positions/open` and `GET /portfolio/nav`, and a per-ticker `get`
    // loop costs one Redis round-trip per holding, on both endpoints, on every
    // dashboard refresh.
    missingTickers = await timeSpan('prices.cache', () =>
      this.readCachedPrices(tickers, redisKeyFor, resultKeyFor, prices),
    );

    // When each missing ticker first failed (the `price_miss:` markers). Read
    // once, here, for both the self-heal below and the poll further down.
    // Only read when something below uses them: a STOCK to heal, or a poll.
    const firstFailedAt =
      timeoutMs > 0 || missingTickers.some((e) => e.assetType === 'STOCK')
        ? await this.readMissMarkers(missingTickers)
        : new Map<string, number>();
    const failingSince = (e: PriceKeyParts) =>
      firstFailedAt.get(this.missMarkerKey(e));

    // Self-heal: any STOCK missing from Redis is fetched on demand, bypassing
    // market-hours gating. The price cache has a long (7d) TTL, so a stock is
    // only ever absent here when it was never primed (brand-new ticker added
    // during off-hours that the gated background refresh will not touch until
    // the market reopens) or after a Redis restart/flush — without this it
    // would show `--` for hours. primeCacheIfMissing resolves the stored venue
    // itself for provider routing (see symbol-venue.ts), so it cannot mis-route
    // a dotted US class share. Errors are swallowed here — the polling/throw
    // logic below remains the single source of truth for the response.
    // canonicalSymbol carries the venue information (a non-US position can
    // have ticker "VOD" but canonicalSymbol "VOD.L"); fall back to ticker only
    // when the caller did not supply it.
    //
    // `priority`, without waiting: a price we do not have beats the regular
    // refresh, but this is a repair no one waits on, so it never waits in line
    // (it would only pile up waiters and slow down imports). If no slot is
    // free, a later dashboard load tries again. Each listing (US or not) is
    // tried at most once per refresh interval, and a chronically failing one
    // only once per CHRONIC_SELF_HEAL_RETRY_MS, so a dead symbol costs few
    // provider calls. A try that got no Finnhub slot does not count.
    const healNow = Date.now();
    for (const [key, at] of this.selfHealNextTryAt) {
      if (at <= healNow) this.selfHealNextTryAt.delete(key);
    }
    for (const entry of missingTickers) {
      if (entry.assetType !== 'STOCK') continue;
      const healKey = redisKeyFor(entry);
      if (this.selfHealNextTryAt.has(healKey)) continue;
      const since = failingSince(entry);
      const chronic =
        since !== undefined &&
        healNow - since >= MarketDataService.PRICE_MISS_CHRONIC_AFTER_MS;
      this.selfHealNextTryAt.set(
        healKey,
        healNow +
          (chronic
            ? MarketDataService.CHRONIC_SELF_HEAL_RETRY_MS
            : STOCK_REFRESH_INTERVAL_MS),
      );
      void this.stockRefresh
        .primeCacheIfMissing(
          entry.ticker,
          entry.canonicalSymbol ?? entry.ticker,
          'priority',
        )
        .then((outcome) => {
          // No call was made, so the next dashboard load may try again.
          if (outcome === 'RATE_LIMITED')
            this.selfHealNextTryAt.delete(healKey);
        })
        .catch(() => undefined);
    }

    // Same self-heal for CRYPTO, in ONE batched CoinGecko call. Crypto has no
    // market-hours gating, so a miss here means the key was never primed or
    // expired during backend downtime — without this the dashboard waits up to
    // 5 min for the background cron (and its tick fails whole on a single 429).
    // primeCacheForAssets never throws, coalesces per-asset in-flight primes,
    // and pauses itself for a cooldown after a failed fetch. NOTE: unlike the
    // stock leg above there is NO hard upstream rate limiter on the crypto
    // path — the coalescing collapses concurrent same-asset calls and the
    // cooldown bounds sequential re-fires to ~1/min while CoinGecko is down,
    // but distinct cold assets across request waves still fetch unthrottled.
    const missingCrypto = missingTickers.flatMap((entry) =>
      entry.assetType === 'CRYPTO' && entry.cryptoAssetId
        ? [{ ticker: entry.ticker, cryptoAssetId: entry.cryptoAssetId }]
        : [],
    );
    if (missingCrypto.length > 0) {
      void this.cryptoRefresh
        .primeCacheForAssets(missingCrypto)
        .catch(() => undefined);
    }

    // Fast path — all prices found
    if (missingTickers.length === 0) {
      return prices;
    }

    // Polling path — wait up to timeoutMs for missing tickers to appear in Redis
    if (timeoutMs > 0) {
      // Split off the tickers we already know don't resolve. The poll exists
      // for a GENUINELY cold cache (new ticker, Redis restart), which the
      // self-heal primes above fill within ~1-2s. A delisted or unpriceable
      // ticker is different: it re-misses on EVERY request, so without this it
      // costs the full timeout on every dashboard refresh, forever — and on
      // BOTH /portfolio/nav and /positions/open concurrently.
      //
      // "The poll expired" is a LATENCY fact, not a data fact — a rate-limited
      // prime or a mass-cold cache looks the same as a delisted symbol at the
      // deadline. So a first failure is not enough to stop waiting: only a
      // ticker that has been failing for longer than PRICE_MISS_CHRONIC_AFTER_MS
      // is written off. Skipping the wait cannot block its recovery either,
      // because the poll only READS — the price key is written by the
      // background primes fired above, which still run for skipped tickers
      // (a stock one only every CHRONIC_SELF_HEAL_RETRY_MS).
      const now = Date.now();
      const isChronic = (e: PriceKeyParts) => {
        const since = failingSince(e);
        return (
          since !== undefined &&
          now - since >= MarketDataService.PRICE_MISS_CHRONIC_AFTER_MS
        );
      };
      const awaited = missingTickers.filter((e) => !isChronic(e));
      const skipped = missingTickers.filter(isChronic);
      if (skipped.length > 0) {
        // `log`, not `debug`: production log levels typically drop debug, and
        // this is the one line explaining WHY a request was suddenly fast.
        // The ticker list is capped — an unbounded one would be the
        // log-cardinality problem ADR-65 was careful to avoid.
        const named = skipped.slice(0, 5).map((t) => t.ticker);
        this.logger.log(
          `Not waiting on ${skipped.length} chronically-unpriceable ticker(s): ` +
            named.join(', ') +
            (skipped.length > named.length ? ', …' : ''),
        );
      }

      let stillAwaited = awaited;
      const pollStartedAt = Date.now();
      const deadline = pollStartedAt + timeoutMs;
      // The single biggest latency contributor a dashboard refresh can hit:
      // up to `timeoutMs` of 500ms sleeps waiting for a background prime. It
      // is timed as its own phase, and the tickers that never resolve are
      // NAMED below — a `prices.poll=2000ms` line that does not say WHICH
      // ticker cost the two seconds just moves the guessing one level down.
      await timeSpan('prices.wait', async () => {
        while (stillAwaited.length > 0 && Date.now() < deadline) {
          await this.sleep(500);
          stillAwaited = await this.readCachedPrices(
            stillAwaited,
            redisKeyFor,
            resultKeyFor,
            prices,
          );
        }
      });
      if (stillAwaited.length > 0) {
        // Capped like the chronic-skip line above — bounded log cardinality.
        const named = stillAwaited.slice(0, 5).map((t) => t.ticker);
        // The MEASURED elapsed time, not the configured `timeoutMs`: the loop
        // tests the deadline before sleeping, so the real wait runs up to one
        // ~500ms sleep past it. Logging the setting as though it were the
        // measurement would misreport the very number this line exists to give.
        this.logger.warn(
          `Price poll gave up after ${Date.now() - pollStartedAt}ms on ` +
            `${stillAwaited.length} ticker(s): ` +
            named.join(', ') +
            (stillAwaited.length > named.length ? ', …' : ''),
        );
      }

      // The skipped ones may have been primed in the background while we
      // waited — one cheap re-read rather than reporting a gap for data that
      // has since arrived.
      const stillSkipped =
        skipped.length > 0 && awaited.length > 0
          ? await this.readCachedPrices(
              skipped,
              redisKeyFor,
              resultKeyFor,
              prices,
            )
          : skipped;

      // Record (or renew) the failure for everything STILL unresolved — the
      // skipped ones included, so a chronic ticker's marker does not lapse and
      // lend it a full poll again every hour. Deliberately after the re-read
      // above, so a ticker that just resolved is not marked. The original
      // first-failure instant is preserved, so renewing never resets the
      // chronic clock.
      await this.writeMissMarkers(
        [...stillAwaited, ...stillSkipped],
        firstFailedAt,
        now,
      );

      // Rebuild in the caller's original order — `readCachedPrices` promises
      // it, and the 503 body's `tickers` array should not look shuffled.
      const unresolved = new Set([
        ...stillAwaited.map(resultKeyFor),
        ...stillSkipped.map(resultKeyFor),
      ]);
      missingTickers = missingTickers.filter((e) =>
        unresolved.has(resultKeyFor(e)),
      );

      if (missingTickers.length > 0) {
        const missingList = missingTickers.map((t) => t.ticker).join(', ');
        if (onMissing === 'throw') {
          this.logger.error(
            `Price still missing after ${timeoutMs}ms for: ${missingList}`,
          );
          throw new ServiceUnavailableException({
            errorCode: 'PRICE_DATA_UNAVAILABLE',
            tickers: missingTickers.map((t) => t.ticker),
            message: 'Price data not yet available. Please retry shortly.',
          });
        }
        // 'omit': the missing keys stay absent from the map so the caller can
        // surface the gap structurally (never a fabricated 0). This is an
        // anticipated, handled outcome — e.g. a delisted ticker the user has
        // not closed yet re-misses on EVERY list load — so it logs at warn,
        // not error (steady-state ERROR spam would drown real alerts).
        this.logger.warn(
          `Price still missing after ${timeoutMs}ms for: ${missingList} (omitted from batch result)`,
        );
      }
    }

    return prices;
  }

  /**
   * Returns ranked crypto assets for client-side search.
   * The request path reads Redis first and never calls CoinGecko directly.
   */
  async getCoinList(): Promise<CryptoAssetListEntry[]> {
    return this.coingecko.getCryptoAssetList();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get exchange and currency for a stock ticker.
   * Checks Redis cache first, then falls back to Finnhub.
   */
  async getSymbolInfo(ticker: string): Promise<SymbolInfoDto> {
    const upperTicker = ticker.toUpperCase();
    const redisKey = `${MarketDataService.SYMBOL_INFO_REDIS_PREFIX}${upperTicker}`;

    const cached = await this.redisService.get(redisKey);
    if (cached) {
      this.logger.debug(`Redis cache hit for symbol info: ${upperTicker}`);
      return {
        ticker: upperTicker,
        ...(JSON.parse(cached) as CachedSymbolInfo),
      };
    }

    // `live`, not `interactive`: this endpoint has no per-user limit and the web
    // does not call it, so it must not be able to use up the slots kept for
    // users (TODO.md).
    const slot = this.rateLimiter.tryConsume('live');
    if (!slot) {
      this.logger.warn(
        `Rate limit exhausted; rejecting on-demand symbol info fetch for ${upperTicker}`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Symbol info is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }
    let info: Awaited<ReturnType<FinnhubProvider['getSymbolInfo']>>;
    try {
      info = await this.finnhub.getSymbolInfo(upperTicker);
    } finally {
      slot.release();
    }

    if (info.exchange || info.currency) {
      const cacheValue = JSON.stringify({
        exchange: info.exchange,
        currency: info.currency,
      });
      await this.redisService.set(
        redisKey,
        cacheValue,
        MarketDataService.SYMBOL_INFO_TTL,
      );
      this.logger.debug(
        `Fetched and cached symbol info for ${upperTicker}: exchange=${info.exchange}, currency=${info.currency}`,
      );
    }

    return {
      ticker: upperTicker,
      exchange: info.exchange,
      currency: info.currency,
    };
  }

  /**
   * Get FX rates for all currencies relative to a base currency.
   * Uses ExchangeRate-API (unchanged from previous implementation).
   *
   * Redis-first. On a miss the outbound fetch is **single-flighted** per base
   * currency: one dashboard refresh fans out to `/portfolio/nav` and
   * `/positions/open` concurrently, and both call this — without coalescing a
   * cold cache costs two identical provider round-trips, each on a user's
   * critical path. `FxRefreshService` normally keeps the key warm so this
   * path is rare; the coalescing is what makes the rare case cost one fetch
   * instead of N.
   */
  async getFXRates(
    baseCurrency: string,
    opts: { allowStale?: boolean } = {},
  ): Promise<FXRateResponseDto> {
    const upperBase = baseCurrency.toUpperCase();
    const redisKey = `${MarketDataService.FX_RATES_REDIS_PREFIX}${upperBase}`;

    // `fx.lookup` = the Redis GET itself, hit or miss. Named for what it
    // MEASURES rather than for an outcome: a label meaning "served from Redis"
    // that also appeared on a miss would send a reader to the wrong hypothesis
    // when it shows up next to `fx.fetch`.
    const cached = await timeSpan('fx.lookup', () =>
      this.redisService.get(redisKey),
    );
    if (cached) {
      this.logger.debug(`Redis cache hit for FX rates: ${upperBase}`);
      const parsed = JSON.parse(cached) as Partial<FXRateResponseDto> &
        Pick<FXRateResponseDto, 'base' | 'rates'>;
      // Entries written before `asOf`/`stale` existed have neither. Unknown
      // vintage surfaces as `null`, never a fabricated timestamp; `stale` is
      // false because such an entry WAS written by a live fetch.
      return {
        base: parsed.base,
        rates: parsed.rates,
        asOf: parsed.asOf ?? null,
        stale: parsed.stale ?? false,
      };
    }

    // Recently-failed provider: skip straight to the fallback instead of
    // paying the full fetch timeout again. Without this, a sustained outage
    // costs EVERY request ~10s — the degraded path would be slower than the
    // periodic cliff this change set exists to remove.
    // The in-flight check is a narrow tie-breaker, not a common path: while the
    // backoff is armed no new fetch starts here, and `refreshFXRates` never
    // registers in the map — so the two can only coexist in the single
    // microtask between the rejection handler arming the backoff and the
    // `finally` clearing the map. Joining a live attempt is the better answer
    // in that window; both branches end at the same fallback regardless.
    const backoffUntil = this.fxFetchBackoffUntil.get(upperBase) ?? 0;
    if (Date.now() < backoffUntil && !this.inFlightFxFetch.has(upperBase)) {
      if (opts.allowStale === true) {
        const fallback = await timeSpan('fx.stale', () =>
          this.lastKnownGoodFXRates(upperBase),
        );
        if (fallback !== null) return fallback;
      }
      throw new Error(
        `FX provider unavailable for ${upperBase} (backing off after a recent failure)`,
      );
    }

    // Join an in-flight fetch rather than starting a second one. NOTE the
    // joiner must go through the same fallback handling below — returning the
    // shared promise directly would let a caller that opted into `allowStale`
    // receive the raw rejection just because it arrived second.
    const inFlight = this.inFlightFxFetch.get(upperBase);
    // `fx.join` vs `fx.fetch` is the difference between "the provider is slow"
    // and "we call the provider too often": a single-flighted call is paid once
    // but WAITED ON by every concurrent request, so without this split N
    // joiners look like N slow provider calls.
    const label = inFlight === undefined ? 'fx.fetch' : 'fx.join';
    const pending = inFlight ?? this.startFXRatesFetch(upperBase, redisKey);
    try {
      return await timeSpan(label, () => pending);
    } catch (err) {
      if (opts.allowStale === true) {
        const fallback = await timeSpan('fx.stale', () =>
          this.lastKnownGoodFXRates(upperBase),
        );
        if (fallback !== null) return fallback;
      }
      throw err;
    }
  }

  /**
   * Start (and register) a single-flight provider fetch. The entry is removed
   * on BOTH outcomes: a failed fetch must not pin a rejected promise that
   * every later caller would re-await instead of retrying.
   */
  private startFXRatesFetch(
    upperBase: string,
    redisKey: string,
  ): Promise<FXRateResponseDto> {
    const fetchPromise = this.fetchAndCacheFXRates(upperBase, redisKey);
    this.inFlightFxFetch.set(upperBase, fetchPromise);
    // The `.catch` is what keeps a rejection from surfacing as an unhandled
    // rejection on THIS bookkeeping branch; real callers still see the error
    // through their own `await` of `fetchPromise`.
    void fetchPromise
      .then(
        () => this.fxFetchBackoffUntil.delete(upperBase),
        () =>
          this.fxFetchBackoffUntil.set(
            upperBase,
            Date.now() + MarketDataService.FX_FETCH_BACKOFF_MS,
          ),
      )
      .finally(() => this.inFlightFxFetch.delete(upperBase));
    return fetchPromise;
  }

  /**
   * Last-known-good rates from the `FxRate` table, or `null` when they do not
   * qualify. Three independent gates, each guarding a different way this could
   * mislead:
   *
   * 1. **Sustained outage only.** The newest `updatedAt` is a durable record of
   *    last successful provider contact (written on every fetch), so it — not
   *    "the cache key was missing" — decides whether the outage has lasted
   *    longer than {@link MarketDataService.FX_SUSTAINED_OUTAGE_MS}. This
   *    matters because `RedisService.get` returns null for a BROKEN Redis
   *    exactly as it does for an expired key: without this gate, a one-second
   *    provider blip while Redis is down would show the user an outage banner.
   * 2. **Bounded staleness.** Past {@link MarketDataService.FX_RATES_MAX_STALE_MS}
   *    without contact we stop serving at all — an honest gap beats a
   *    plausible-looking wrong NAV (convention 14).
   * 3. **Newest batch only.** `syncFxRatesToDb` upserts and never deletes, so a
   *    currency the provider stops returning keeps a frozen `updatedAt`
   *    forever. Such orphans are excluded rather than served or allowed to
   *    drag the freshness check down.
   *
   * `asOf` is the PROVIDER's publication time, never our fetch time — see
   * `providerAsOf` on the model. Null when unknown; never fabricated.
   */
  private async lastKnownGoodFXRates(
    upperBase: string,
  ): Promise<FXRateResponseDto | null> {
    let rows: {
      currency: string;
      rate: Decimal;
      updatedAt: Date;
      providerAsOf: Date | null;
    }[];
    try {
      rows = await this.prisma.fxRate.findMany({
        where: { base: upperBase },
        select: {
          currency: true,
          rate: true,
          updatedAt: true,
          providerAsOf: true,
        },
      });
    } catch (err) {
      this.logger.error(
        `FX last-known-good lookup failed for ${upperBase}:`,
        err,
      );
      return null;
    }
    if (rows.length === 0) return null;

    const newest = rows.reduce(
      (max, r) => (r.updatedAt > max ? r.updatedAt : max),
      rows[0].updatedAt,
    );
    const sinceContactMs = Date.now() - newest.getTime();

    // Gate 1 — a transient blip is not an outage. Stay loud (503) so the UI
    // shows the existing "FX unavailable" state rather than claiming the
    // portfolio is running on old rates.
    if (sinceContactMs < MarketDataService.FX_SUSTAINED_OUTAGE_MS) {
      this.logger.debug(
        `FX provider failed for ${upperBase} but was reachable ${Math.round(sinceContactMs / 1000)}s ago ` +
          '— treating as transient, not serving last-known-good.',
      );
      return null;
    }

    // Gate 2 — bounded staleness.
    if (sinceContactMs > MarketDataService.FX_RATES_MAX_STALE_MS) {
      this.logger.warn(
        `FX last-known-good for ${upperBase} is ${Math.round(sinceContactMs / 3_600_000)}h old ` +
          '— beyond the staleness bound, surfacing the gap instead.',
      );
      return null;
    }

    // Gate 3 — newest batch only.
    const batch = rows.filter(
      (r) =>
        newest.getTime() - r.updatedAt.getTime() <=
        MarketDataService.FX_BATCH_WINDOW_MS,
    );
    const orphans = rows.length - batch.length;
    if (orphans > 0) {
      this.logger.warn(
        `Excluded ${orphans} orphaned FxRate row(s) for ${upperBase} (currencies the provider stopped returning).`,
      );
    }

    // Drop the in-band `0` sentinel rather than carrying it forward: a stored
    // 0 means "the provider omitted this currency", not "this currency is
    // worthless". Leaving it in would hand `requireFxRate` a rate it must
    // reject anyway — better to present the currency as genuinely absent.
    const rates: Record<string, number> = {};
    for (const r of batch) {
      const value = r.rate.toNumber();
      if (value !== 0) rates[r.currency] = value;
    }
    rates[upperBase] = 1;

    // The provider's own publication time for this batch. Rows written before
    // the column existed have none — an unknown vintage stays null and the UI
    // falls back to time-less wording.
    const published = batch.reduce<Date | null>(
      (max, r) =>
        r.providerAsOf !== null && (max === null || r.providerAsOf > max)
          ? r.providerAsOf
          : max,
      null,
    );

    this.logger.warn(
      `Serving LAST-KNOWN-GOOD FX rates for ${upperBase} ` +
        `(provider unreachable for ${Math.round(sinceContactMs / 60_000)}m; ` +
        `quote published ${published?.toISOString() ?? 'unknown'}).`,
    );
    return {
      base: upperBase,
      rates,
      asOf: published?.toISOString() ?? null,
      stale: true,
    };
  }

  /**
   * Force a provider fetch and re-cache, bypassing the Redis read. This is
   * what the pre-warm tick calls: going through {@link getFXRates} would find
   * the still-valid key, return early, and let it expire anyway — the refresh
   * has to rewrite the key to reset its TTL.
   */
  async refreshFXRates(baseCurrency: string): Promise<FXRateResponseDto> {
    const upperBase = baseCurrency.toUpperCase();
    const redisKey = `${MarketDataService.FX_RATES_REDIS_PREFIX}${upperBase}`;
    // Deliberately bypasses the read path's failure backoff: the tick IS the
    // recovery probe, so if it also backed off nothing would ever retry.
    const result = await this.fetchAndCacheFXRates(upperBase, redisKey);
    this.fxFetchBackoffUntil.delete(upperBase);
    return result;
  }

  /**
   * Whether the Redis cache is actually usable. The pre-warm reports on this
   * because `RedisService.set` swallows its errors: without the check a tick
   * would log "refreshed 2/2" while writing no key at all, and the one signal
   * an operator has for this feature would say everything is fine.
   */
  get isPriceCacheAvailable(): boolean {
    return this.redisService.isAvailable;
  }

  private async fetchAndCacheFXRates(
    upperBase: string,
    redisKey: string,
  ): Promise<FXRateResponseDto> {
    const url = `https://open.er-api.com/v6/latest/${upperBase}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(MarketDataService.FX_RATES_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(
        `ExchangeRate-API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = (await response.json()) as ExchangeRateApiResponse;

    if (data.result !== 'success' || !data.rates) {
      throw new Error(
        `ExchangeRate-API returned unexpected response for ${upperBase}`,
      );
    }

    const invertedRates: Record<string, number> = {};
    for (const [currency, rate] of Object.entries(data.rates)) {
      invertedRates[currency] = rate === 0 ? 0 : 1 / rate;
    }
    invertedRates[upperBase] = 1;

    // The PROVIDER's publication time, not our fetch time. These differ by up
    // to ~24h on the open-access endpoint (it republishes roughly daily), and
    // the user-facing question is "how old is this number" — so stamping
    // `new Date()` here would put a wrong time in front of the user.
    // `time_last_update_unix` is seconds; absent → unknown, never invented.
    const publishedAt =
      typeof data.time_last_update_unix === 'number'
        ? new Date(data.time_last_update_unix * 1000)
        : null;

    const result: FXRateResponseDto = {
      base: upperBase,
      rates: invertedRates,
      asOf: publishedAt?.toISOString() ?? null,
      stale: false,
    };

    await this.redisService.set(
      redisKey,
      JSON.stringify(result),
      MarketDataService.FX_RATES_TTL,
    );
    this.logger.debug(
      `Fetched and cached FX rates for ${upperBase} (${Object.keys(invertedRates).length} currencies)`,
    );

    // Sync to DB for SQL-side sorting — fire-and-forget, never blocks the response.
    this.syncFxRatesToDb(upperBase, invertedRates, publishedAt).catch(
      (err: unknown) => {
        this.logger.warn(
          `Failed to sync FX rates to DB for ${upperBase}: ${String(err)}`,
        );
      },
    );

    return result;
  }

  private async syncFxRatesToDb(
    base: string,
    rates: Record<string, number>,
    publishedAt: Date | null,
  ): Promise<void> {
    const entries = Object.entries(rates);
    if (entries.length === 0) return;
    // `updatedAt = NOW()` records OUR contact with the provider (which is what
    // decides "sustained outage"); `providerAsOf` records when the provider
    // published the quote (which is what the user is shown). Two different
    // facts — see the model.
    await this.prisma.$executeRaw`
      INSERT INTO "FxRate" (base, currency, rate, "updatedAt", "providerAsOf")
      VALUES ${Prisma.join(
        entries.map(
          ([currency, rate]) =>
            Prisma.sql`(${base}, ${currency}, ${rate}, NOW(), ${publishedAt})`,
        ),
      )}
      ON CONFLICT (base, currency)
      DO UPDATE SET rate = EXCLUDED.rate, "updatedAt" = NOW(),
                    "providerAsOf" = EXCLUDED."providerAsOf"
    `;
    this.logger.debug(
      `Synced ${entries.length} FX rates to DB for base ${base}`,
    );
  }

  /**
   * Search Finnhub for stock symbols matching `query`. Filters to common-stock
   * matches whose suffix maps to one of our Exchange rows. Cached in Redis for
   * 24 hours and rate-limited via the shared Finnhub bucket.
   *
   * `rateLimit.lane` picks the limiter lane AND the failure behaviour — the lane
   * IS the interactive-vs-import discriminant (not an inferred proxy), so a future
   * caller can't accidentally inherit interactive degradation:
   *  - **`interactive`** — the interactive endpoint. Consumes a reserved slot
   *    (non-blocking) and, when Finnhub is unavailable (no slot OR a thrown
   *    error), DEGRADES to the local `StockAsset` master (Redis → Finnhub → DB →
   *    error) so the user isn't failed for a transient outage.
   *  - **`live`** (default) — a plain non-blocking call with NO DB fallback: a
   *    full window / Finnhub error throws straight through. (Import's no-deadline
   *    path; it must resolve only from the authoritative provider, never a
   *    possibly-stale local row.)
   *  - **`priority`** — WAITS up to `deadlineMs` for a slot (CSV-import
   *    resolution), throwing 503 `FINNHUB_RATE_LIMITED_TIMEOUT` only if the
   *    deadline elapses — a rate limit defers the call, never a "symbol not found".
   *    No DB fallback (same reason as `live`).
   */
  async searchStockSymbols(
    query: string,
    rateLimit:
      | { lane?: 'live' | 'interactive' }
      | { lane: 'priority'; deadlineMs: number } = {
      lane: 'live',
    },
  ): Promise<StockSymbolSearchResponseDto> {
    const normalized = query.trim().toUpperCase();
    if (!normalized) {
      return { query: normalized, matches: [] };
    }

    const redisKey = `${MarketDataService.STOCK_SEARCH_REDIS_PREFIX}${normalized}`;
    const readCached = async () => {
      const raw = await this.redisService.get(redisKey);
      return raw ? (JSON.parse(raw) as StockSymbolSearchResponseDto) : null;
    };
    const cached = await readCached();
    if (cached) {
      this.logger.debug(`Redis hit for stock search: ${normalized}`);
      return cached;
    }

    // The lane is the explicit interactive-vs-import discriminant: ONLY the
    // `interactive` lane degrades to the local DB (Redis → Finnhub → DB → error).
    // Making `interactive` explicit also stopped the import resolver's default `live`
    // lane from using up the interactive reserve.
    const lane: RateLimitLane = rateLimit.lane ?? 'live';
    const isInteractive = lane === 'interactive';

    let slot: FinnhubSlot | null;
    if (rateLimit.lane === 'priority') {
      slot = await this.rateLimiter.acquire('priority', rateLimit.deadlineMs);
      if (!slot) {
        this.logger.warn(
          `Import stock search timed out waiting for a Finnhub slot: ${normalized}`,
        );
        throw new ServiceUnavailableException({
          errorCode: 'FINNHUB_RATE_LIMITED_TIMEOUT',
          message:
            'Symbol resolution timed out waiting for upstream rate-limit capacity.',
        });
      }
      // While we waited, another search (another import) may have cached the
      // same query. Then the unsent slot goes back at once.
      let cachedAfterWait: StockSymbolSearchResponseDto | null;
      try {
        cachedAfterWait = await readCached();
      } catch (error) {
        slot.cancel(); // the call was never sent
        throw error;
      }
      if (cachedAfterWait) {
        slot.cancel();
        return cachedAfterWait;
      }
    } else {
      slot = this.rateLimiter.tryConsume(lane);
    }
    if (!slot) {
      if (isInteractive) {
        // No reserved slot for interactive search → serve already-known symbols
        // from the local StockAsset master instead of failing the user outright.
        this.logger.warn(
          `Finnhub slot unavailable; serving stock search from the DB for ${normalized}`,
        );
        return this.searchStockAssetsFromDb(normalized, query);
      }
      // Non-interactive (`live`): no DB fallback — fail through as before.
      this.logger.warn(
        `Rate limit exhausted; rejecting stock search for ${normalized}`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Symbol search is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }

    let matches: Awaited<ReturnType<FinnhubProvider['searchSymbols']>>;
    try {
      matches = await this.finnhub.searchSymbols(normalized);
    } catch (error) {
      // Interactive search degrades to the DB on a transient Finnhub failure
      // (429 / timeout / 5xx); the other lanes re-throw so the import worker can
      // retry rather than commit a DB-resolved symbol.
      if (!isInteractive) throw error;
      this.logger.warn(
        `Finnhub search failed (${error instanceof Error ? error.message : String(error)}); ` +
          `serving stock search from the DB for ${normalized}`,
      );
      return this.searchStockAssetsFromDb(normalized, query);
    } finally {
      slot.release();
    }

    // Filter to stock-like listings via the shared whitelist (the SAME set the
    // daily universe enumeration uses), so search and enumeration can
    // never drift on "what counts as a stock".
    const commonStocks = matches.filter((m) => isStockLikeType(m.type));

    // Build a map of suffix → exchange row, including the empty suffix (US default).
    const exchanges = await this.prisma.exchange.findMany();
    const exchangeBySuffix = new Map(
      exchanges.map((e) => [e.exchangeCode.toUpperCase(), e]),
    );

    // Per-symbol master data where known (populated by the enumerations + the
    // write-through). Finnhub search returns NO currency, and a symbol's
    // currency can differ from its exchange's nominal one (HK RMB dual-counters
    // trade in CNY, not HKD; some HK listings trade in USD) — so prefer
    // StockAsset.currency, falling back to the exchange default for a symbol
    // not yet in the master. The stored VENUE is likewise authoritative
    // (see symbol-venue.ts): for a dotted US class share ("BRK.B", "MKC.V") the suffix is a
    // share class, not an exchange code, so only the master (the US
    // enumeration stores `exchangeId = US` for them) can place it correctly.
    const symbolList = commonStocks.map((m) => m.symbol);
    const assetRows = symbolList.length
      ? await this.prisma.stockAsset.findMany({
          where: { canonicalSymbol: { in: symbolList } },
          select: {
            canonicalSymbol: true,
            currency: true,
            exchange: {
              select: {
                id: true,
                exchangeCode: true,
                name: true,
                currency: true,
              },
            },
          },
        })
      : [];
    const currencyBySymbol = new Map(
      assetRows.map((a) => [a.canonicalSymbol, a.currency]),
    );
    const assetExchangeBySymbol = new Map(
      assetRows
        .filter((a) => a.exchange !== null)
        .map((a) => [a.canonicalSymbol, a.exchange]),
    );

    const result: StockSymbolSearchResponseDto = {
      query: normalized,
      matches: [],
    };

    // Finnhub can return the same canonical symbol more than once (e.g. "META"
    // appears as both "META PLATFORMS INC-CLASS A" and "Meta Platforms Inc").
    // A canonical symbol names exactly one listing, so equal canonical symbols
    // are the same selectable row — keep the first only, so the picker doesn't
    // show co-selecting duplicates.
    const seenSymbols = new Set<string>();
    for (const m of commonStocks) {
      // Venue resolution (see symbol-venue.ts): stored master venue first (authoritative —
      // disambiguates "MKC.V" NYSE class share from TSX Venture), then the
      // suffix, then the string-provable US class-share rule ("BRK.B": a
      // single-letter suffix that is no seeded venue code is a share class,
      // and Finnhub's venue-suffix vocabulary IS the seed). Nothing matches →
      // drop, as before (e.g. multi-letter preferred-share suffixes).
      const storedExchange = assetExchangeBySymbol.get(m.symbol);
      const exchange =
        storedExchange ??
        exchangeBySuffix.get(exchangeCodeFromSymbol(m.symbol)) ??
        (isUsClassShareSymbol(m.symbol)
          ? exchangeBySuffix.get('US')
          : undefined);
      if (!exchange) {
        // No resolvable venue — drop silently.
        continue;
      }
      if (seenSymbols.has(m.symbol)) {
        continue;
      }
      seenSymbols.add(m.symbol);
      result.matches.push({
        canonicalSymbol: m.symbol,
        displaySymbol: m.displaySymbol,
        description: m.description,
        exchange: {
          id: exchange.id,
          exchangeCode: exchange.exchangeCode,
          name: exchange.name,
          currency: currencyBySymbol.get(m.symbol) ?? exchange.currency,
        },
      });
    }

    await this.redisService.set(
      redisKey,
      JSON.stringify(result),
      MarketDataService.STOCK_SEARCH_TTL,
    );

    // Universal write-through: persist every resolved listing into the
    // StockAsset master so the (provider-rate-limited) Finnhub search becomes a
    // one-time cost per symbol. Subsequent symbol resolutions — notably the
    // data-import preview and the name-backfill cron — read the DB
    // instead of the provider. Runs only on a Redis cache MISS (this code path),
    // so it fires at most once per query per TTL window. Best-effort: a failure
    // never affects the search result the user is waiting on.
    await this.persistStockAssetsFromSearch(result.matches);

    return result;
  }

  /**
   * Write searched listings into the StockAsset master so the (rate-limited)
   * Finnhub search becomes a one-time cost per symbol AND the local DB can serve
   * the fallback search. Two steps, both on a Redis MISS only:
   *  1. create-only bulk insert (`skipDuplicates`) of NEW symbols, seeded with the
   *     Finnhub `description` as a PROVISIONAL name. The Yahoo name backfill later
   *     upgrades it to a cleaner display form (see the StockAsset comment in schema.prisma) — a descriptive overwrite,
   *     not load-bearing. An empty Finnhub description is stored as NULL (the
   *     pending marker, gap policy), never "".
   *  2. fill-if-null for PRE-EXISTING rows still pending a name (e.g. created by a
   *     position before its Yahoo fetch landed) — never clobbers an existing name.
   * `exchangeId` + `currency` are the reference copy the import resolver reads.
   * Best-effort: a failure never affects the search result the user is waiting on.
   */
  private async persistStockAssetsFromSearch(
    matches: StockSymbolSearchMatchDto[],
  ): Promise<void> {
    if (matches.length === 0) return;
    const rows = matches.map((m) => ({
      canonicalSymbol: m.canonicalSymbol,
      name: m.description.trim() || null,
      exchangeId: m.exchange.id,
      currency: m.exchange.currency,
    }));
    try {
      const { count } = await this.prisma.stockAsset.createMany({
        data: rows,
        skipDuplicates: true,
      });
      // Fill the name on PRE-EXISTING rows still pending (name IS NULL) without
      // clobbering a resolved name. Skip entirely when every row was just inserted
      // (count === rows.length) — those already carry their name from `create`, so
      // there are no pre-existing rows to fill and we save N writes on the
      // user-facing cache-miss path (the common "all-new-symbols" search).
      if (count < rows.length) {
        await Promise.all(
          rows
            .filter((r) => r.name !== null)
            .map((r) =>
              this.prisma.stockAsset.updateMany({
                where: { canonicalSymbol: r.canonicalSymbol, name: null },
                data: { name: r.name },
              }),
            ),
        );
      }
    } catch (error) {
      this.logger.warn(
        `StockAsset write-through failed for search results: ` +
          `${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Fallback symbol search served from the local StockAsset master when Finnhub
   * is unavailable (rate-limited or erroring). Mirrors Finnhub by matching on BOTH
   * the canonical symbol (prefix) AND the company name (substring, case-insensitive)
   * so a name query like "apple" still resolves AAPL — no "why not this time?"
   * surprise. Only rows with a resolved exchange are returnable: the DTO needs the
   * exchange's id/code/name/currency and the frontend's supported-currency filter
   * keys off it.
   *
   * NOT cached in Redis: a degraded snapshot must not block a fresh Finnhub result
   * for up to the 24h TTL once the provider recovers. An empty DB result RE-RAISES
   * the rate-limit error rather than returning an empty "no matches" — we genuinely
   * could not check, so we must not assert the symbol does not exist (gap policy).
   *
   * The name substring match is an unindexed scan; ACCEPTED because `stock_assets`
   * is a bounded GLOBAL listing master (not per-user) and this runs only on the
   * rare degraded path (Finnhub down). Revisit only if the master grows by orders
   * of magnitude.
   */
  private async searchStockAssetsFromDb(
    normalized: string,
    rawQuery: string,
  ): Promise<StockSymbolSearchResponseDto> {
    const limit = MarketDataService.STOCK_SEARCH_DB_FALLBACK_LIMIT;
    const nameQuery = rawQuery.trim();

    // Symbol matches (exact + prefix) are the highest relevance and are fetched
    // FIRST with their own budget, so a flood of name-only matches can never crowd
    // the symbol the user typed out of the capped result (mirrors Finnhub, where a
    // symbol hit always outranks a description hit). Truncation here can only ever
    // drop *other* symbol-prefix matches, never bury an exact hit under name noise.
    const symbolRows = await this.prisma.stockAsset.findMany({
      where: {
        exchangeId: { not: null },
        canonicalSymbol: { startsWith: normalized },
      },
      include: { exchange: true },
      orderBy: { canonicalSymbol: 'asc' },
      take: limit,
    });

    // Company-name matches fill any slots the symbol matches left free. Exclude
    // rows already caught by the symbol prefix so the two sets never overlap.
    const remaining = limit - symbolRows.length;
    const nameRows =
      nameQuery && remaining > 0
        ? await this.prisma.stockAsset.findMany({
            where: {
              exchangeId: { not: null },
              name: { contains: nameQuery, mode: 'insensitive' },
              NOT: { canonicalSymbol: { startsWith: normalized } },
            },
            include: { exchange: true },
            orderBy: { canonicalSymbol: 'asc' },
            take: remaining,
          })
        : [];

    const rows = [...symbolRows, ...nameRows];
    if (rows.length === limit) {
      // At the cap — further matches MAY exist beyond it (we don't over-fetch to
      // tell exactly), so flag it rather than silently bounding coverage.
      this.logger.warn(
        `DB fallback search for "${normalized}" reached the ${limit}-row cap`,
      );
    }

    const rank = (symbol: string): number => {
      if (symbol === normalized) return 0; // exact symbol first
      if (symbol.startsWith(normalized)) return 1; // then prefix matches
      return 2; // then name-only matches
    };

    const matches: StockSymbolSearchMatchDto[] = [];
    for (const r of rows) {
      if (!r.exchange) continue; // defensive: FK could dangle (deleted exchange)
      matches.push(
        MarketDataService.stockAssetToMatch(
          r.canonicalSymbol,
          r.name,
          r.currency,
          r.exchange,
        ),
      );
    }
    matches.sort(
      (a, b) =>
        rank(a.canonicalSymbol) - rank(b.canonicalSymbol) ||
        a.canonicalSymbol.localeCompare(b.canonicalSymbol),
    );

    if (matches.length === 0) {
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Symbol search is temporarily unavailable. Please retry shortly.',
      });
    }
    this.logger.debug(
      `DB fallback served ${matches.length} match(es) for stock search: ${normalized}`,
    );
    return { query: normalized, matches };
  }

  /**
   * Map a StockAsset row + its resolved Exchange to a search match DTO. Shared by
   * the DB fallback and the boot hydration so the row→DTO shape (and the
   * symbol-as-displaySymbol / name-pending→symbol fallbacks) lives in ONE place.
   * Caller guarantees `exchange` is non-null.
   */
  private static stockAssetToMatch(
    canonicalSymbol: string,
    name: string | null,
    assetCurrency: string | null,
    exchange: {
      id: string;
      exchangeCode: string;
      name: string;
      currency: string;
    },
  ): StockSymbolSearchMatchDto {
    return {
      canonicalSymbol,
      // StockAsset stores no displaySymbol; the canonical form is an acceptable
      // display for this provider-less path.
      displaySymbol: canonicalSymbol,
      // name is the company description; fall back to the symbol if still pending.
      description: name ?? canonicalSymbol,
      exchange: {
        id: exchange.id,
        exchangeCode: exchange.exchangeCode,
        name: exchange.name,
        // The per-symbol trading currency (StockAsset.currency) is preferred over
        // the exchange's nominal currency — they DIFFER for dual-counter securities
        // (e.g. the HK RMB counter 80700.HK trades in CNY, not the HK exchange's
        // HKD, and USD-traded HK listings in USD). Falls back to the exchange
        // currency only when the master has none (null).
        currency: assetCurrency ?? exchange.currency,
      },
    };
  }

  /**
   * Cold-start cache warming: on a fresh boot (no `stock_search:*` keys in Redis),
   * pre-populate the query-keyed search cache from the StockAsset master so a
   * re-search of an already-known ticker right after a restart serves from Redis
   * without a Finnhub call. EXACT-symbol entries only — the cache is query-keyed
   * while the DB is symbol-keyed, so a `stock_search:{SYMBOL}` → single-match entry
   * warms the dominant "type the exact ticker" case; prefix / name searches after a
   * cold start still go Finnhub → DB fallback.
   *
   * Only rows updated within the cache TTL AND carrying a name + exchange are
   * warmed, so every entry is complete. Skipped entirely once any search key
   * exists — a warm cache may hold richer multi-match results we must not clobber.
   * Bounded + best-effort; nothing here is on a user-facing path.
   */
  async hydrateStockSearchCacheFromDb(): Promise<void> {
    if (!this.redisService.isAvailable) return;
    const prefix = MarketDataService.STOCK_SEARCH_REDIS_PREFIX;
    if (await this.redisService.hasKeyMatching(`${prefix}*`)) {
      this.logger.debug('Stock-search cache already warm — skipping hydration');
      return;
    }

    const ttl = MarketDataService.STOCK_SEARCH_TTL;
    const limit = MarketDataService.STOCK_SEARCH_HYDRATION_LIMIT;
    const now = Date.now();
    const cutoff = new Date(now - ttl * 1000);
    // `updatedAt` is "row last touched" (the name-backfill cron also bumps it), so
    // this is a recency proxy, not strict data-freshness — fine here: the warmed
    // facts (symbol / name / exchange) are stable regardless of the row's age.
    const rows = await this.prisma.stockAsset.findMany({
      where: {
        updatedAt: { gt: cutoff },
        exchangeId: { not: null },
        name: { not: null },
      },
      include: { exchange: true },
      orderBy: { updatedAt: 'desc' },
      take: limit,
    });
    if (rows.length === 0) return;
    if (rows.length === limit) {
      this.logger.warn(
        `Stock-search hydration reached the ${limit}-row cap — older entries not warmed`,
      );
    }

    const entries: { key: string; value: string; ttlSeconds: number }[] = [];
    for (const r of rows) {
      if (!r.exchange) continue; // defensive (exchangeId already filtered non-null)
      const value: StockSymbolSearchResponseDto = {
        query: r.canonicalSymbol,
        matches: [
          MarketDataService.stockAssetToMatch(
            r.canonicalSymbol,
            r.name,
            r.currency,
            r.exchange,
          ),
        ],
      };
      // Remaining TTL so a row last updated 23h ago expires ~1h from now (honours
      // the < 24h freshness the rows were selected for), floored at 60s.
      const ageSeconds = Math.floor((now - r.updatedAt.getTime()) / 1000);
      const ttlSeconds = Math.max(60, ttl - ageSeconds);
      entries.push({
        key: `${prefix}${r.canonicalSymbol}`,
        value: JSON.stringify(value),
        ttlSeconds,
      });
    }
    // NX: never clobber an entry a live search wrote in the tiny window between
    // the cold-start check and here (the warm-cache guard handles the bulk case).
    await this.redisService.setMany(entries, { onlyIfAbsent: true });
    this.logger.log(
      `Hydrated ${entries.length} stock-search cache entr${
        entries.length === 1 ? 'y' : 'ies'
      } from the DB`,
    );
  }
}
