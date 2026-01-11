import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface AlphaVantageQuote {
  'Global Quote': {
    '05. price': string;
    '08. previous close': string;
  };
}

interface AlphaVantageCrypto {
  'Realtime Currency Exchange Rate': {
    '5. Exchange Rate': string;
    '8. Bid Price': string;
    '9. Ask Price': string;
  };
}

interface AlphaVantageTimeSeries {
  'Time Series (Daily)': {
    [date: string]: {
      '4. close': string;
    };
  };
}

@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private readonly apiKey: string | undefined;
  private readonly PRICE_CACHE_TTL = 60000; // 1 minute
  private readonly BENCHMARK_CACHE_TTL = 3600000; // 1 hour
  private readonly RATE_LIMIT_DELAY = 250; // 250ms between API calls
  private cache = new Map<string, CacheEntry<any>>();

  constructor(private configService: ConfigService) {
    this.apiKey = this.configService.get<string>('ALPHA_VANTAGE_API_KEY');
    if (!this.apiKey || this.apiKey === 'your_api_key_here') {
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
   * Sleep utility for rate limiting
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Get current price for a single ticker
   */
  async getCurrentPrice(
    ticker: string,
    assetType: 'STOCK' | 'CRYPTO',
  ): Promise<number> {
    if (!this.apiKey || this.apiKey === 'your_api_key_here') {
      throw new Error('Alpha Vantage API key not configured');
    }

    const cacheKey = `market_price_${ticker}_${assetType}`;

    // Check cache first
    const cached = this.getFromCache<number>(cacheKey);
    if (cached !== null) {
      this.logger.debug(`Cache hit for ${ticker}`);
      return cached;
    }

    // Fetch from Alpha Vantage
    let price: number = 0;

    try {
      if (assetType === 'CRYPTO') {
        // For crypto, use CURRENCY_EXCHANGE_RATE
        const url = `https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=${ticker}&to_currency=USD&apikey=${this.apiKey}`;
        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Alpha Vantage API error: ${response.status}`);
        }

        const data: AlphaVantageCrypto = await response.json();

        if (data['Realtime Currency Exchange Rate']) {
          price = parseFloat(
            data['Realtime Currency Exchange Rate']['5. Exchange Rate'],
          );
        } else {
          throw new Error(`Invalid response for crypto ${ticker}`);
        }
      } else {
        // For stocks, use GLOBAL_QUOTE
        const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${ticker}&apikey=${this.apiKey}`;
        const response = await fetch(url);

        if (!response.ok) {
          throw new Error(`Alpha Vantage API error: ${response.status}`);
        }

        const data: AlphaVantageQuote = await response.json();

        if (data['Global Quote'] && data['Global Quote']['05. price']) {
          price = parseFloat(data['Global Quote']['05. price']);
        } else {
          throw new Error(`Invalid response for stock ${ticker}`);
        }
      }

      if (price > 0) {
        // Cache the result
        this.setCache(cacheKey, price, this.PRICE_CACHE_TTL);
        this.logger.debug(`Fetched and cached price for ${ticker}: ${price}`);
        return price;
      }

      throw new Error(`Invalid price for ${ticker}`);
    } catch (error) {
      this.logger.error(`Error fetching price for ${ticker}:`, error);
      throw error;
    }
  }

  /**
   * Get prices for multiple tickers with rate limiting
   */
  async getBatchPrices(
    tickers: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }>,
  ): Promise<Record<string, number>> {
    const prices: Record<string, number> = {};

    // Alpha Vantage has rate limits (5 API calls per minute for free tier)
    // So we fetch sequentially with a small delay
    for (const { ticker, assetType } of tickers) {
      try {
        const price = await this.getCurrentPrice(ticker, assetType);
        prices[ticker] = price;
        // Add delay to avoid rate limiting
        await this.sleep(this.RATE_LIMIT_DELAY);
      } catch (error) {
        this.logger.error(`Failed to fetch price for ${ticker}:`, error);
        prices[ticker] = 0;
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
  ): Promise<Array<{ date: string; value: number }>> {
    if (!this.apiKey || this.apiKey === 'your_api_key_here') {
      throw new Error('Alpha Vantage API key not configured');
    }

    const startDateStr = startDate.toISOString().split('T')[0];
    const endDateStr = endDate.toISOString().split('T')[0];
    const cacheKey = `market_benchmark_${symbol}_${startDateStr}_${endDateStr}`;

    // Check cache (benchmark data can be cached longer)
    const cached = this.getFromCache<Array<{ date: string; value: number }>>(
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

      const result: Array<{ date: string; value: number }> = [];

      for (const [date, values] of Object.entries(timeSeries)) {
        const dateTime = new Date(date).getTime();
        if (dateTime >= startTime && dateTime <= endTime) {
          result.push({
            date,
            value: parseFloat(values['4. close']),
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
}
