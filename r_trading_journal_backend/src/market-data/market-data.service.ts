import {
  BadRequestException,
  Injectable,
  Logger,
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
import { StockSymbolSearchResponseDto } from './dto/stock-symbol-search.dto';
import { RedisService } from '../redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import {
  CoinGeckoProvider,
  CryptoAssetListEntry,
} from './providers/coingecko.provider';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { StockRefreshService } from './stock-refresh.service';
import { serializeDecimal } from '../common/decimal';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface CachedStockPrice {
  ticker: string;
  open?: number;
  high?: number;
  low?: number;
  price?: number;
  volume?: number;
  latestTradingDay?: string;
  previousClose?: number;
  // Raw provider numbers (absolute change, percent change). Null when the
  // provider did not supply them — never 0. `changePercent` is the percent
  // figure (e.g. 0.95 = 0.95%); the egress converts it to a fraction string.
  change?: number | null;
  changePercent?: number | null;
}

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
 * Raw per-ticker snapshot read from the Redis cache: provider numbers, not yet
 * serialized for the wire. `change` / `changePercent` are null when the
 * provider did not supply them — never 0. `changePercent` is the percent figure
 * (e.g. 0.95 = 0.95%), converted to a fraction at the egress boundary.
 */
interface RawPriceDetail {
  price: number;
  change: number | null;
  changePercent: number | null;
}

/**
 * Per-ticker market snapshot returned by the batch price API.
 *
 * Wire contract (project decimal rule, convention #9): `change` and
 * `changePercent` cross as decimal STRINGS (re-hydrated to Decimal on the
 * client), never display-formatted. `changePercent` is a FRACTION, not a
 * percent — a 0.95% move serializes as "0.0095", a −1.2% move as "-0.012".
 * `change` is the absolute price move in the asset's own currency.
 *
 * Both are null when the provider did not supply them — never fabricated as 0
 * (0 is a real, meaningful change). `change` is always null for CRYPTO because
 * CoinGecko exposes only the percent; it is never derived from the percent.
 *
 * Change-window semantics differ by asset type — STOCK is "current price vs
 * previous official close" (today's session move), CRYPTO is a rolling
 * trailing-24h change — so callers must label it per asset type rather than
 * assume one shared window. price/change/changePercent all come from the same
 * cached snapshot (one Redis write), so they can never be mismatched.
 *
 * All three fields cross as decimal strings (convention #9); `price` is always
 * present (missing-price tickers are omitted), so it is non-null.
 */
export interface PriceDetail {
  price: string;
  change: string | null;
  changePercent: string | null;
}

interface CachedSymbolInfo {
  exchange: string;
  currency: string;
}

interface ExchangeRateApiResponse {
  result?: string;
  base_code?: string;
  rates?: Record<string, number>;
}

const REDIS_PRICE_PREFIX = 'price:';

@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private readonly BENCHMARK_CACHE_TTL = 3600000; // 1 hour
  private benchmarkCache = new Map<string, CacheEntry<unknown>>();

  private static readonly SYMBOL_INFO_REDIS_PREFIX = 'symbol_info:';
  private static readonly SYMBOL_INFO_TTL = 30 * 24 * 60 * 60; // 30 days
  private static readonly FX_RATES_REDIS_PREFIX = 'fx_rates:';
  private static readonly FX_RATES_TTL = 15 * 60; // 15 minutes
  private static readonly STOCK_SEARCH_REDIS_PREFIX = 'stock_search:';
  private static readonly STOCK_SEARCH_TTL = 24 * 60 * 60; // 24 hours

  constructor(
    private readonly redisService: RedisService,
    private readonly finnhub: FinnhubProvider,
    private readonly coingecko: CoinGeckoProvider,
    private readonly prisma: PrismaService,
    private readonly rateLimiter: FinnhubRateLimiterService,
    private readonly stockRefresh: StockRefreshService,
  ) {}

  /**
   * Read stock ticker data from Redis (populated by TickerRefreshService).
   * Falls back to a live Finnhub call if not cached.
   */
  async getStockTickerData(ticker: string): Promise<StockTickerData> {
    const redisKey = `${REDIS_PRICE_PREFIX}STOCK:${ticker}`;
    const cached = await this.redisService.get(redisKey);

    if (cached) {
      this.logger.debug(`Redis hit for stock ${ticker}`);
      const data = JSON.parse(cached) as CachedStockPrice;
      return {
        ticker: data.ticker,
        assetType: 'STOCK',
        // Money fields as decimal strings (convention #9); null (not 0) when
        // the field is genuinely absent — 0 is a real price, not "unknown".
        open: this.toDecimalString(data.open ?? null),
        high: this.toDecimalString(data.high ?? null),
        low: this.toDecimalString(data.low ?? null),
        price: this.toDecimalString(data.price ?? null),
        volume: data.volume ?? null,
        latestTradingDay: data.latestTradingDay ?? null,
        previousClose: this.toDecimalString(data.previousClose ?? null),
        // changePercent is a fraction ("0.0095" = 0.95%).
        change: this.toDecimalString(data.change ?? null),
        changePercent: this.toFractionString(data.changePercent ?? null),
      };
    }

    this.logger.debug(`Redis miss for stock ${ticker} — fetching from Finnhub`);
    if (!this.rateLimiter.tryConsume()) {
      this.logger.warn(
        `Rate limit exhausted; rejecting on-demand quote fetch for ${ticker}`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Stock price is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }
    try {
      const quote = await this.finnhub.getQuote(ticker);
      return {
        ticker,
        assetType: 'STOCK',
        open: this.toDecimalString(quote.open),
        high: this.toDecimalString(quote.high),
        low: this.toDecimalString(quote.low),
        price: this.toDecimalString(quote.price),
        // The live quote carries no volume / trading-day — null, not 0 / "".
        volume: null,
        latestTradingDay: null,
        previousClose: this.toDecimalString(quote.previousClose),
        change: this.toDecimalString(quote.change),
        changePercent: this.toFractionString(quote.changePercent),
      };
    } catch (error) {
      this.logger.error(`Error fetching stock ${ticker}:`, error);
      throw error;
    }
  }

  /**
   * Read crypto ticker data from Redis (populated by CryptoRefreshService).
   * Requires cryptoAssetId because crypto tickers are not globally unique.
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

    const redisKey = `${REDIS_PRICE_PREFIX}CRYPTO:${cryptoAssetId}`;
    const cached = await this.redisService.get(redisKey);

    if (cached) {
      this.logger.debug(`Redis hit for crypto ${cryptoAssetId}`);
      const data = JSON.parse(cached) as CachedCryptoPrice;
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
        // null when CoinGecko did not supply it — never fabricated as 0.
        changePercent: this.toFractionString(data.changePercent ?? null),
      };
    }

    throw new ServiceUnavailableException({
      errorCode: 'PRICE_DATA_UNAVAILABLE',
      tickers: [ticker],
      message: 'Price data not yet available. Please retry shortly.',
    });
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
   * Get prices for multiple tickers — reads exclusively from Redis.
   * StockRefreshService and CryptoRefreshService keep Redis warm in the background.
   *
   * For CRYPTO entries, `cryptoAssetId` is required and the Redis key is
   * `price:CRYPTO:{cryptoAssetId}`.
   *
   * When timeoutMs > 0, polls Redis for missing tickers up to that duration.
   * If tickers are still missing after the timeout, throws ServiceUnavailableException
   * with errorCode 'PRICE_DATA_UNAVAILABLE' so callers never silently receive 0 prices.
   */
  async getBatchPrices(
    tickers: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }>,
    timeoutMs = 0,
  ): Promise<Record<string, number>> {
    // Numeric projection for internal consumers (NAV / open-position market
    // value) that only need the price. The change figures are carried by the
    // detail variant below — both share the same Redis-resolution core.
    const details = await this.resolveBatchPriceDetails(tickers, timeoutMs);
    const prices: Record<string, number> = {};
    for (const [key, detail] of Object.entries(details)) {
      prices[key] = detail.price;
    }
    return prices;
  }

  /**
   * Batch price lookup that also returns each ticker's absolute + percent
   * change. Backs the public `POST /market/batch` endpoint. See `PriceDetail`
   * for the wire contract (decimal-string change fields, fraction percent,
   * null-not-0 policy, per-asset-type change-window semantics).
   */
  async getBatchPriceDetails(
    tickers: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }>,
    timeoutMs = 0,
  ): Promise<Record<string, PriceDetail>> {
    const raw = await this.resolveBatchPriceDetails(tickers, timeoutMs);
    const details: Record<string, PriceDetail> = {};
    for (const [key, r] of Object.entries(raw)) {
      details[key] = {
        // price is always present here (missing-price tickers are omitted by
        // parsePriceDetail), so it serializes to a non-null decimal string.
        price: serializeDecimal(new Prisma.Decimal(r.price)),
        change: this.toDecimalString(r.change),
        changePercent: this.toFractionString(r.changePercent),
      };
    }
    return details;
  }

  /**
   * Serialize an absolute provider number as a decimal string (wire contract).
   * Null stays null — never coerced to 0.
   */
  private toDecimalString(value: number | null): string | null {
    return value != null ? serializeDecimal(new Prisma.Decimal(value)) : null;
  }

  /**
   * Convert a provider percent figure (e.g. 0.95 = 0.95%) to a decimal-string
   * fraction (→ "0.0095"). Null stays null — never coerced to 0.
   */
  private toFractionString(percent: number | null): string | null {
    return percent != null
      ? serializeDecimal(new Prisma.Decimal(percent).div(100))
      : null;
  }

  /**
   * Parse a cached price payload into a RawPriceDetail (provider numbers, not
   * yet wire-serialized). Returns null when the payload has no usable price so
   * the caller treats the ticker as still missing (preserving the existing
   * "omit / poll / throw" semantics).
   */
  private parsePriceDetail(cached: string): RawPriceDetail | null {
    const data = JSON.parse(cached) as CachedBatchPrice;
    if (data.price == null) return null;
    return {
      price: data.price,
      change: data.change ?? null,
      changePercent: data.changePercent ?? null,
    };
  }

  private async resolveBatchPriceDetails(
    tickers: Array<{
      assetType: 'STOCK' | 'CRYPTO';
      ticker: string;
      cryptoAssetId?: string;
      canonicalSymbol?: string | null;
    }>,
    timeoutMs = 0,
  ): Promise<Record<string, RawPriceDetail>> {
    const prices: Record<string, RawPriceDetail> = {};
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

    const redisKeyFor = (entry: {
      assetType: string;
      ticker: string;
      cryptoAssetId?: string;
    }) => {
      const suffix =
        entry.assetType === 'CRYPTO' ? entry.cryptoAssetId : entry.ticker;
      return `${REDIS_PRICE_PREFIX}${entry.assetType}:${suffix}`;
    };
    const resultKeyFor = (entry: {
      assetType: string;
      ticker: string;
      cryptoAssetId?: string;
    }) =>
      entry.assetType === 'CRYPTO' && entry.cryptoAssetId
        ? entry.cryptoAssetId
        : entry.ticker;

    // First pass — read all from Redis
    const remaining: typeof tickers = [];
    for (const entry of tickers) {
      const redisKey = redisKeyFor(entry);
      try {
        const cached = await this.redisService.get(redisKey);
        const detail = cached ? this.parsePriceDetail(cached) : null;
        if (detail) {
          prices[resultKeyFor(entry)] = detail;
        } else {
          remaining.push(entry);
        }
      } catch (error) {
        this.logger.error(`Failed to read price for ${entry.ticker}:`, error);
        remaining.push(entry);
      }
    }
    missingTickers = remaining;

    // Self-heal: any STOCK missing from Redis is fetched on demand, bypassing
    // market-hours gating. The price cache has a long (7d) TTL, so a stock is
    // only ever absent here when it was never primed (brand-new ticker added
    // during off-hours that the gated background refresh will not touch until
    // the market reopens) or after a Redis restart/flush — without this it
    // would show `--` for hours. primeCacheIfMissing already coalesces
    // concurrent calls and respects the Finnhub rate limiter, so this cannot
    // stampede upstream. The ticker itself is a reliable Finnhub/Yahoo routing
    // proxy (a dot suffix ⇒ non-US ⇒ Yahoo). Errors are swallowed here — the
    // polling/throw logic below remains the single source of truth for the
    // response. canonicalSymbol is the authoritative Finnhub-vs-Yahoo router
    // (a non-US position can have ticker "VOD" but canonicalSymbol "VOD.L");
    // fall back to ticker only when the caller did not supply it.
    for (const entry of missingTickers) {
      if (entry.assetType !== 'STOCK') continue;
      void this.stockRefresh
        .primeCacheIfMissing(
          entry.ticker,
          entry.canonicalSymbol ?? entry.ticker,
        )
        .catch(() => undefined);
    }

    // Fast path — all prices found
    if (missingTickers.length === 0) {
      return prices;
    }

    // Polling path — wait up to timeoutMs for missing tickers to appear in Redis
    if (timeoutMs > 0) {
      const deadline = Date.now() + timeoutMs;

      while (missingTickers.length > 0 && Date.now() < deadline) {
        await this.sleep(500);

        const stillMissing: typeof tickers = [];
        for (const entry of missingTickers) {
          const redisKey = redisKeyFor(entry);
          try {
            const cached = await this.redisService.get(redisKey);
            const detail = cached ? this.parsePriceDetail(cached) : null;
            if (detail) {
              prices[resultKeyFor(entry)] = detail;
            } else {
              stillMissing.push(entry);
            }
          } catch (error) {
            this.logger.error(
              `Failed to read price for ${entry.ticker}:`,
              error,
            );
            stillMissing.push(entry);
          }
        }
        missingTickers = stillMissing;
      }

      if (missingTickers.length > 0) {
        this.logger.error(
          `Price still missing after ${timeoutMs}ms for: ${missingTickers.map((t) => t.ticker).join(', ')}`,
        );
        throw new ServiceUnavailableException({
          errorCode: 'PRICE_DATA_UNAVAILABLE',
          tickers: missingTickers.map((t) => t.ticker),
          message: 'Price data not yet available. Please retry shortly.',
        });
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
   * Get historical benchmark data for a symbol.
   * Uses in-memory cache (large payloads, infrequent access).
   */
  async getBenchmarkData(
    symbol: string,
    startDate: Date,
    endDate: Date,
  ): Promise<
    Array<{
      date: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    }>
  > {
    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];
    const cacheKey = `market_benchmark_${symbol}_${startDateStr}_${endDateStr}`;

    type BenchmarkRow = {
      date: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
    };
    const cached = this.getFromBenchmarkCache<BenchmarkRow[]>(cacheKey);
    if (cached !== null) {
      this.logger.debug(`Cache hit for benchmark ${symbol}`);
      return cached;
    }

    try {
      const data = await this.finnhub.getHistoricalData(
        symbol,
        startDate,
        endDate,
      );

      const result = data.map((d) => ({
        date: d.date,
        open: d.open,
        high: d.high,
        low: d.low,
        close: d.close,
        volume: d.volume,
      }));

      result.sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
      );

      this.setBenchmarkCache(cacheKey, result, this.BENCHMARK_CACHE_TTL);
      this.logger.debug(`Fetched and cached benchmark data for ${symbol}`);

      return result;
    } catch (error) {
      this.logger.error(`Error fetching benchmark data for ${symbol}:`, error);
      return [];
    }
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

    if (!this.rateLimiter.tryConsume()) {
      this.logger.warn(
        `Rate limit exhausted; rejecting on-demand symbol info fetch for ${upperTicker}`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Symbol info is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }
    const info = await this.finnhub.getSymbolInfo(upperTicker);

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
   */
  async getFXRates(baseCurrency: string): Promise<FXRateResponseDto> {
    const upperBase = baseCurrency.toUpperCase();
    const redisKey = `${MarketDataService.FX_RATES_REDIS_PREFIX}${upperBase}`;

    const cached = await this.redisService.get(redisKey);
    if (cached) {
      this.logger.debug(`Redis cache hit for FX rates: ${upperBase}`);
      return JSON.parse(cached) as FXRateResponseDto;
    }

    const url = `https://open.er-api.com/v6/latest/${upperBase}`;
    const response = await fetch(url);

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

    const result: FXRateResponseDto = {
      base: upperBase,
      rates: invertedRates,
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
    this.syncFxRatesToDb(upperBase, invertedRates).catch((err: unknown) => {
      this.logger.warn(
        `Failed to sync FX rates to DB for ${upperBase}: ${String(err)}`,
      );
    });

    return result;
  }

  private async syncFxRatesToDb(
    base: string,
    rates: Record<string, number>,
  ): Promise<void> {
    const entries = Object.entries(rates);
    if (entries.length === 0) return;
    await this.prisma.$executeRaw`
      INSERT INTO "FxRate" (base, currency, rate, "updatedAt")
      VALUES ${Prisma.join(
        entries.map(
          ([currency, rate]) =>
            Prisma.sql`(${base}, ${currency}, ${rate}, NOW())`,
        ),
      )}
      ON CONFLICT (base, currency)
      DO UPDATE SET rate = EXCLUDED.rate, "updatedAt" = NOW()
    `;
    this.logger.debug(
      `Synced ${entries.length} FX rates to DB for base ${base}`,
    );
  }

  private getFromBenchmarkCache<T>(key: string): T | null {
    const entry = this.benchmarkCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.benchmarkCache.delete(key);
      return null;
    }
    return entry.data as T;
  }

  private setBenchmarkCache<T>(key: string, data: T, ttlMs: number): void {
    this.benchmarkCache.set(key, { data, expiresAt: Date.now() + ttlMs });
  }

  /**
   * Search Finnhub for stock symbols matching `query`. Filters to common-stock
   * matches whose suffix maps to one of our Exchange rows. Cached in Redis for
   * 24 hours and rate-limited via the shared Finnhub bucket.
   */
  async searchStockSymbols(
    query: string,
  ): Promise<StockSymbolSearchResponseDto> {
    const normalized = query.trim().toUpperCase();
    if (!normalized) {
      return { query: normalized, matches: [] };
    }

    const redisKey = `${MarketDataService.STOCK_SEARCH_REDIS_PREFIX}${normalized}`;
    const cached = await this.redisService.get(redisKey);
    if (cached) {
      this.logger.debug(`Redis hit for stock search: ${normalized}`);
      return JSON.parse(cached) as StockSymbolSearchResponseDto;
    }

    if (!this.rateLimiter.tryConsume()) {
      this.logger.warn(
        `Rate limit exhausted; rejecting stock search for ${normalized}`,
      );
      throw new ServiceUnavailableException({
        errorCode: 'FINNHUB_RATE_LIMITED',
        message:
          'Symbol search is temporarily unavailable due to upstream rate limits. Please retry shortly.',
      });
    }

    const matches = await this.finnhub.searchSymbols(normalized);

    // Whitelist of Finnhub "type" values we treat as stock-like: exchange-listed,
    // priced in fiat, and compatible with our quantity/price/cost model.
    const ALLOWED_TYPES = new Set([
      'Common Stock',
      'Equity', // Finnhub catch-all for equities
      'Preferred Stock',
      'REIT',
      'ETP', // Exchange Traded Products (ETFs, tracker funds)
      'ETN', // Exchange Traded Notes
      'ADR', // American Depositary Receipt
      'GDR', // Global Depositary Receipt
      'Canadian DR', // Canadian depositary receipt
      'SDR', // Swedish Depositary Receipt
      'NVDR', // Non-Voting Depositary Receipt (Thailand)
      'CDI', // CHESS Depositary Interest (Australia)
      'Receipt', // Generic depositary receipt
      'NY Reg Shrs', // NY-registered ordinary shares (e.g. ASML, Unilever NV)
      'Dutch Cert', // Dutch certificates
      'Foreign Sh.', // Foreign-listed ordinary shares
      'Savings Share', // Italian savings shares
      'Stapled Security', // Stapled securities (AU/SG REIT-style)
      'Unit', // Trust / MLP units
      'Ltd Part', // Limited partnership units
      'MLP', // Master Limited Partnership
      'Royalty Trust',
      'Tracking Stock',
      'Closed-End Fund', // Trades like equity on exchange
    ]);
    const commonStocks = matches.filter((m) => ALLOWED_TYPES.has(m.type));

    // Build a map of suffix → exchange row, including the empty suffix (US default).
    const exchanges = await this.prisma.exchange.findMany();
    const exchangeBySuffix = new Map(
      exchanges.map((e) => [e.exchangeCode.toUpperCase(), e]),
    );

    const result: StockSymbolSearchResponseDto = {
      query: normalized,
      matches: [],
    };

    for (const m of commonStocks) {
      const suffix = this.parseSuffix(m.symbol);
      const exchange = exchangeBySuffix.get(suffix);
      if (!exchange) {
        // No matching exchange in our table — drop silently.
        continue;
      }
      result.matches.push({
        canonicalSymbol: m.symbol,
        displaySymbol: m.displaySymbol,
        description: m.description,
        exchange: {
          id: exchange.id,
          exchangeCode: exchange.exchangeCode,
          name: exchange.name,
          currency: exchange.currency,
        },
      });
    }

    await this.redisService.set(
      redisKey,
      JSON.stringify(result),
      MarketDataService.STOCK_SEARCH_TTL,
    );

    return result;
  }

  /**
   * Extract the exchange suffix from a canonical symbol.
   * "AAPL" → "US" (no dot = default to US).
   * "AAPL.MX" → "MX".
   * "2330.TW" → "TW".
   */
  private parseSuffix(symbol: string): string {
    const dotIndex = symbol.lastIndexOf('.');
    if (dotIndex === -1) return 'US';
    return symbol.slice(dotIndex + 1).toUpperCase();
  }
}
