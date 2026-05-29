import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MarketDataProvider,
  QuoteData,
  SymbolInfoResult,
  OHLCVData,
  SymbolSearchMatch,
} from './market-data-provider.interface';
import { InvalidStockSymbolError } from '../errors/invalid-stock-symbol.error';

interface FinnhubQuoteResponse {
  c: number; // current price
  d: number | null; // change (null before market opens)
  dp: number | null; // percent change (null before market opens)
  h: number; // high
  l: number; // low
  o: number; // open
  pc: number; // previous close
  t: number; // timestamp (unix seconds)
}

interface FinnhubProfileResponse {
  country?: string;
  currency?: string;
  exchange?: string;
  ipo?: string;
  marketCapitalization?: number;
  name?: string;
  phone?: string;
  shareOutstanding?: number;
  ticker?: string;
  weburl?: string;
  logo?: string;
  finnhubIndustry?: string;
}

interface FinnhubCandleResponse {
  s: string; // status: "ok" or "no_data"
  c?: number[]; // close
  h?: number[]; // high
  l?: number[]; // low
  o?: number[]; // open
  v?: number[]; // volume
  t?: number[]; // timestamps (unix seconds)
}

const FETCH_TIMEOUT_MS = 10_000;

@Injectable()
export class FinnhubProvider implements MarketDataProvider {
  private readonly logger = new Logger(FinnhubProvider.name);
  private readonly apiKey: string | undefined;
  private readonly baseUrl = 'https://finnhub.io/api/v1';

  constructor(private configService: ConfigService) {
    this.apiKey = this.configService.get<string>('FINNHUB_API_KEY');
    if (!this.apiKey) {
      this.logger.warn(
        'FINNHUB_API_KEY not configured — market data will not be available',
      );
    }
  }

  get isConfigured(): boolean {
    return !!this.apiKey;
  }

  async getQuote(ticker: string): Promise<QuoteData> {
    if (!this.apiKey) {
      throw new Error('Finnhub API key not configured');
    }

    const url = `${this.baseUrl}/quote?symbol=${encodeURIComponent(ticker)}&token=${this.apiKey}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Finnhub API error: ${response.status}`);
    }

    const data = (await response.json()) as FinnhubQuoteResponse;

    if (data.c === 0 && data.h === 0 && data.l === 0 && data.o === 0) {
      this.logger.warn(`Invalid stock symbol detected: ${ticker}`);
      throw new InvalidStockSymbolError(ticker);
    }

    return {
      ticker,
      price: data.c,
      open: data.o,
      high: data.h,
      low: data.l,
      previousClose: data.pc,
      // null (not 0) when Finnhub omits the change figures — e.g. when previous
      // close is 0 for a brand-new listing. Honest gap, not a fake flat day.
      change: data.d ?? null,
      changePercent: data.dp ?? null,
      timestamp: data.t,
    };
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfoResult> {
    if (!this.apiKey) {
      this.logger.warn(
        'Finnhub API key not configured — cannot fetch symbol info',
      );
      return { ticker, exchange: null, currency: null, name: null };
    }

    try {
      const url = `${this.baseUrl}/stock/profile2?symbol=${encodeURIComponent(ticker)}&token=${this.apiKey}`;
      const response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(`Finnhub API error: ${response.status}`);
      }

      const data = (await response.json()) as FinnhubProfileResponse;

      return {
        ticker,
        exchange: data.exchange || null,
        currency: data.currency || null,
        name: data.name || null,
      };
    } catch (error) {
      this.logger.error(`Error fetching symbol info for ${ticker}:`, error);
      return { ticker, exchange: null, currency: null, name: null };
    }
  }

  /**
   * Search Finnhub's symbol database. Returns raw matches; caller is
   * responsible for filtering by type and mapping to our exchange table.
   */
  async searchSymbols(query: string): Promise<SymbolSearchMatch[]> {
    if (!this.apiKey) {
      throw new Error('Finnhub API key not configured');
    }

    const url = `${this.baseUrl}/search?q=${encodeURIComponent(query)}&token=${this.apiKey}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Finnhub API error: ${response.status}`);
    }

    const data = (await response.json()) as {
      count?: number;
      result?: Array<{
        symbol?: string;
        displaySymbol?: string;
        description?: string;
        type?: string;
      }>;
    };

    return (data.result ?? [])
      .filter(
        (r) =>
          typeof r.symbol === 'string' &&
          typeof r.displaySymbol === 'string' &&
          typeof r.description === 'string' &&
          typeof r.type === 'string',
      )
      .map((r) => ({
        symbol: r.symbol as string,
        displaySymbol: r.displaySymbol as string,
        description: r.description as string,
        type: r.type as string,
      }));
  }

  async getHistoricalData(
    symbol: string,
    from: Date,
    to: Date,
  ): Promise<OHLCVData[]> {
    if (!this.apiKey) {
      throw new Error('Finnhub API key not configured');
    }

    const fromUnix = Math.floor(from.getTime() / 1000);
    const toUnix = Math.floor(to.getTime() / 1000);

    const url =
      `${this.baseUrl}/stock/candle?symbol=${encodeURIComponent(symbol)}` +
      `&resolution=D&from=${fromUnix}&to=${toUnix}&token=${this.apiKey}`;

    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Finnhub API error: ${response.status}`);
    }

    const data = (await response.json()) as FinnhubCandleResponse;

    if (
      data.s !== 'ok' ||
      !data.t ||
      !data.o ||
      !data.h ||
      !data.l ||
      !data.c ||
      !data.v
    ) {
      this.logger.warn(`No historical data for ${symbol}: status=${data.s}`);
      return [];
    }

    const result: OHLCVData[] = [];
    for (let i = 0; i < data.t.length; i++) {
      const date = new Date(data.t[i] * 1000);
      result.push({
        date: date.toISOString().split('T')[0],
        open: data.o[i],
        high: data.h[i],
        low: data.l[i],
        close: data.c[i],
        volume: data.v[i],
      });
    }

    return result;
  }
}
