import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StockTickerData, CryptoTickerData, TickerData } from './dto/ticker-data.dto';
import { SymbolInfoDto } from './dto/symbol-info.dto';
import { FXRateResponseDto } from './dto/fx-rate-response.dto';
import { RedisService } from '../redis/redis.service';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface AlphaVantageQuote {
  'Global Quote': {
    '01. symbol': string;
    '02. open': string;
    '03. high': string;
    '04. low': string;
    '05. price': string;
    '06. volume': string;
    '07. latest trading day': string;
    '08. previous close': string;
    '09. change': string;
    '10. change percent': string;
  };
}

interface AlphaVantageCrypto {
  'Realtime Currency Exchange Rate': {
    '1. From_Currency Code': string;
    '2. From_Currency Name': string;
    '3. To_Currency Code': string;
    '4. To_Currency Name': string;
    '5. Exchange Rate': string;
    '6. Last Refreshed': string;
    '7. Time Zone': string;
    '8. Bid Price': string;
    '9. Ask Price': string;
  };
}

interface AlphaVantageOverview {
  Symbol?: string;
  Exchange?: string;
  Currency?: string;
  Name?: string;
}

interface AlphaVantageTimeSeries {
  'Time Series (Daily)': {
    [date: string]: {
      '1. open': string;
      '2. high': string;
      '3. low': string;
      '4. close': string;
      '5. volume': string;
    };
  };
}

@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private readonly apiKey: string | undefined;
  // 5 minutes — intentionally longer than the frontend staleTime (2 min) so that routine
  // 2-min refetches are served from cache and never consume Alpha Vantage quota.
  // Prices shown to the user may be up to 5 min old, which is acceptable for a portfolio journal.
  private readonly TICKER_CACHE_TTL = 5 * 60 * 1000;
  private readonly BENCHMARK_CACHE_TTL = 3600000; // 1 hour
  private readonly RATE_LIMIT_DELAY = 250; // 250ms between API calls
  private cache = new Map<string, CacheEntry<any>>();

  private static readonly SYMBOL_INFO_REDIS_PREFIX = 'symbol_info:';
  private static readonly SYMBOL_INFO_TTL = 30 * 24 * 60 * 60; // 30 days
  private static readonly FX_RATES_REDIS_PREFIX = 'fx_rates:';
  private static readonly FX_RATES_TTL = 15 * 60; // 15 minutes

  constructor(
    private configService: ConfigService,
    private redisService: RedisService,
  ) {
    this.apiKey = this.configService.get<string>('ALPHA_VANTAGE_API_KEY');
    if (!this.apiKey) {
      this.logger.warn(
        'ALPHA_VANTAGE_API_KEY not configured - market data will not be available',
      );
    }
  }

  /**
   * Get cached data if available and not expired
   */
  private getFromCache<T>(key: string): T | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.data;
  }

  /**
   * Store data in cache with TTL
   */
  private setCache<T>(key: string, data: T, ttlMs: number): void {
    this.cache.set(key, { data, expiresAt: Date.now() + ttlMs });
  }

  /**
   * Canonical in-memory cache key for a ticker price entry
   */
  private getTickerCacheKey(assetType: 'STOCK' | 'CRYPTO', ticker: string): string {
    return `ticker_${assetType.toLowerCase()}_${ticker}`;
  }

  /**
   * Sleep utility for rate limiting
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get comprehensive ticker data for a stock
   */
  async getStockTickerData(ticker: string): Promise<StockTickerData> {
    if (!this.apiKey) {
      throw new Error('Alpha Vantage API key not configured');
    }

    const cacheKey = this.getTickerCacheKey('STOCK', ticker);

    // Check cache first
    const cached = this.getFromCache<StockTickerData>(cacheKey);
    if (cached !== null) {
      this.logger.debug(`Cache hit for stock ${ticker}`);
      return cached;
    }

    try {
      const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${ticker}&apikey=${this.apiKey}`;
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`);
      }

      const data: AlphaVantageQuote = await response.json();

      if (!data['Global Quote'] || !data['Global Quote']['05. price']) {
        throw new Error(`Invalid response for stock ${ticker}`);
      }

      const quote = data['Global Quote'];
      const tickerData: StockTickerData = {
        ticker: quote['01. symbol'] || ticker,
        assetType: 'STOCK',
        open: parseFloat(quote['02. open']) || 0,
        high: parseFloat(quote['03. high']) || 0,
        low: parseFloat(quote['04. low']) || 0,
        price: parseFloat(quote['05. price']) || 0,
        volume: parseInt(quote['06. volume']) || 0,
        latestTradingDay: quote['07. latest trading day'] || '',
        previousClose: parseFloat(quote['08. previous close']) || 0,
        change: parseFloat(quote['09. change']) || 0,
        changePercent: quote['10. change percent'] || '0%',
      };

      // Cache the result
      this.setCache(cacheKey, tickerData, this.TICKER_CACHE_TTL);
      this.logger.debug(`Fetched and cached ticker data for stock ${ticker}`);

      return tickerData;
    } catch (error) {
      this.logger.error(`Error fetching ticker data for stock ${ticker}:`, error);
      throw error;
    }
  }

  /**
   * Get comprehensive ticker data for a cryptocurrency
   */
  async getCryptoTickerData(ticker: string): Promise<CryptoTickerData> {
    if (!this.apiKey) {
      throw new Error('Alpha Vantage API key not configured');
    }

    const cacheKey = this.getTickerCacheKey('CRYPTO', ticker);

    // Check cache first
    const cached = this.getFromCache<CryptoTickerData>(cacheKey);
    if (cached !== null) {
      this.logger.debug(`Cache hit for crypto ${ticker}`);
      return cached;
    }

    try {
      const url = `https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=${ticker}&to_currency=USD&apikey=${this.apiKey}`;
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`);
      }

      const data: AlphaVantageCrypto = await response.json();

      if (!data['Realtime Currency Exchange Rate']) {
        throw new Error(`Invalid response for crypto ${ticker}`);
      }

      const rate = data['Realtime Currency Exchange Rate'];
      const tickerData: CryptoTickerData = {
        ticker: rate['1. From_Currency Code'] || ticker,
        assetType: 'CRYPTO',
        name: rate['2. From_Currency Name'] || '',
        price: parseFloat(rate['5. Exchange Rate']) || 0,
        bidPrice: parseFloat(rate['8. Bid Price']) || 0,
        askPrice: parseFloat(rate['9. Ask Price']) || 0,
        lastRefreshed: rate['6. Last Refreshed'] || '',
      };

      // Cache the result
      this.setCache(cacheKey, tickerData, this.TICKER_CACHE_TTL);
      this.logger.debug(`Fetched and cached ticker data for crypto ${ticker}`);

      return tickerData;
    } catch (error) {
      this.logger.error(`Error fetching ticker data for crypto ${ticker}:`, error);
      throw error;
    }
  }

  /**
   * Get ticker data based on asset type
   */
  async getTickerData(
    assetType: 'STOCK' | 'CRYPTO',
    ticker: string,
  ): Promise<TickerData> {
    if (assetType === 'CRYPTO') {
      return this.getCryptoTickerData(ticker);
    }
    return this.getStockTickerData(ticker);
  }

  /**
   * Get prices for multiple tickers with rate limiting
   * Returns just the price for each ticker (for batch operations)
   */
  async getBatchPrices(
    tickers: Array<{ assetType: 'STOCK' | 'CRYPTO'; ticker: string }>,
  ): Promise<Record<string, number>> {
    const prices: Record<string, number> = {};

    // Alpha Vantage has rate limits (5 API calls per minute for free tier).
    // Only sleep between actual API calls (cache misses) — cache hits return immediately.
    let apiCallsMade = 0;
    for (const { assetType, ticker } of tickers) {
      const isCached = this.getFromCache(this.getTickerCacheKey(assetType, ticker)) !== null;
      try {
        if (!isCached) {
          if (apiCallsMade > 0) await this.sleep(this.RATE_LIMIT_DELAY);
          apiCallsMade++; // count the attempt before the call so errors still rate-limit subsequent misses
        }
        const data = await this.getTickerData(assetType, ticker);
        prices[ticker] = data.price;
      } catch (error) {
        this.logger.error(`Failed to fetch price for ${ticker}:`, error);
        // Omit ticker from result so callers can distinguish "unavailable" from a real 0 price
      }
    }

    return prices;
  }

  /**
   * Get historical benchmark data for a symbol
   */
  async getBenchmarkData(
    symbol: string,
    startDate: Date,
    endDate: Date,
  ): Promise<Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>> {
    if (!this.apiKey) {
      throw new Error('Alpha Vantage API key not configured');
    }

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];
    const cacheKey = `market_benchmark_${symbol}_${startDateStr}_${endDateStr}`;

    // Check cache (benchmark data can be cached longer)
    const cached = this.getFromCache<Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>>(
      cacheKey,
    );
    if (cached !== null) {
      this.logger.debug(`Cache hit for benchmark ${symbol}`);
      return cached;
    }

    try {
      // Use TIME_SERIES_DAILY for historical data
      const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${symbol}&outputsize=full&apikey=${this.apiKey}`;
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`);
      }

      const data: AlphaVantageTimeSeries = await response.json();

      if (!data['Time Series (Daily)']) {
        throw new Error(`Invalid response for benchmark ${symbol}`);
      }

      const timeSeries = data['Time Series (Daily)'];
      const startTime = startDate.getTime();
      const endTime = endDate.getTime();

      const result: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }> = [];

      for (const [date, values] of Object.entries(timeSeries)) {
        const dateTime = new Date(date).getTime();
        if (dateTime >= startTime && dateTime <= endTime) {
          result.push({
            date,
            open: parseFloat(values['1. open']),
            high: parseFloat(values['2. high']),
            low: parseFloat(values['3. low']),
            close: parseFloat(values['4. close']),
            volume: parseInt(values['5. volume']),
          });
        }
      }

      // Sort by date ascending
      result.sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
      );

      // Cache for 1 hour
      this.setCache(cacheKey, result, this.BENCHMARK_CACHE_TTL);
      this.logger.debug(`Fetched and cached benchmark data for ${symbol}`);

      return result;
    } catch (error) {
      this.logger.error(`Error fetching benchmark data for ${symbol}:`, error);
      return [];
    }
  }

  /**
   * Get exchange and currency for a stock ticker.
   * Checks Redis cache first, then falls back to Alpha Vantage OVERVIEW endpoint.
   */
  async getSymbolInfo(ticker: string): Promise<SymbolInfoDto> {
    const upperTicker = ticker.toUpperCase();
    const redisKey = `${MarketDataService.SYMBOL_INFO_REDIS_PREFIX}${upperTicker}`;

    const cached = await this.redisService.get(redisKey);
    if (cached) {
      this.logger.debug(`Redis cache hit for symbol info: ${upperTicker}`);
      return { ticker: upperTicker, ...JSON.parse(cached) };
    }

    if (!this.apiKey) {
      this.logger.warn(
        'Alpha Vantage API key not configured - cannot detect exchange',
      );
      return { ticker: upperTicker, exchange: null, currency: null };
    }

    try {
      const url = `https://www.alphavantage.co/query?function=OVERVIEW&symbol=${upperTicker}&apikey=${this.apiKey}`;
      const response = await fetch(url);

      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`);
      }

      const data: AlphaVantageOverview = await response.json();

      const exchange = data.Exchange || null;
      const currency = data.Currency || null;

      if (exchange || currency) {
        const cacheValue = JSON.stringify({ exchange, currency });
        await this.redisService.set(
          redisKey,
          cacheValue,
          MarketDataService.SYMBOL_INFO_TTL,
        );
        this.logger.debug(
          `Fetched and cached symbol info for ${upperTicker}: exchange=${exchange}, currency=${currency}`,
        );
      }

      return { ticker: upperTicker, exchange, currency };
    } catch (error) {
      this.logger.error(
        `Error fetching symbol info for ${upperTicker}:`,
        error,
      );
      return { ticker: upperTicker, exchange: null, currency: null };
    }
  }

  /**
   * Get FX rates for all currencies relative to a base currency.
   * Returns rates in "multiply to convert" convention:
   * rates[X] = how many units of baseCurrency per 1 unit of X.
   *
   * Uses ExchangeRate-API (open access, no key required, 161+ currencies).
   */
  async getFXRates(baseCurrency: string): Promise<FXRateResponseDto> {
    const upperBase = baseCurrency.toUpperCase();
    const redisKey = `${MarketDataService.FX_RATES_REDIS_PREFIX}${upperBase}`;

    const cached = await this.redisService.get(redisKey);
    if (cached) {
      this.logger.debug(`Redis cache hit for FX rates: ${upperBase}`);
      return JSON.parse(cached);
    }

    const url = `https://open.er-api.com/v6/latest/${upperBase}`;
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(
        `ExchangeRate-API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json();

    if (data.result !== 'success' || !data.rates) {
      throw new Error(
        `ExchangeRate-API returned unexpected response for ${upperBase}`,
      );
    }

    // Invert rates: API returns "how many X per 1 base" but we want
    // "how many base per 1 X" so the frontend can multiply to convert.
    const invertedRates: Record<string, number> = {};
    for (const [currency, rate] of Object.entries(data.rates)) {
      const numRate = rate as number;
      invertedRates[currency] = numRate === 0 ? 0 : 1 / numRate;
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

    return result;
  }
}
