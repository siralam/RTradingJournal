import { Injectable, Logger } from '@nestjs/common';
import {
  MarketDataProvider,
  QuoteData,
  SymbolInfoResult,
  OHLCVData,
} from './market-data-provider.interface';
import { InvalidStockSymbolError } from '../errors/invalid-stock-symbol.error';

interface YahooChartMeta {
  currency?: string;
  symbol?: string;
  exchangeName?: string;
  fullExchangeName?: string;
  longName?: string;
  shortName?: string;
  regularMarketPrice?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketTime?: number;
  chartPreviousClose?: number;
  previousClose?: number;
}

interface YahooChartIndicators {
  quote?: Array<{
    open?: Array<number | null>;
    high?: Array<number | null>;
    low?: Array<number | null>;
    close?: Array<number | null>;
    volume?: Array<number | null>;
  }>;
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: YahooChartMeta;
      indicators?: YahooChartIndicators;
      timestamp?: number[];
    }> | null;
    error?: { code?: string; description?: string } | null;
  };
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_REQUESTS = 5;

@Injectable()
export class YahooProvider implements MarketDataProvider {
  private readonly logger = new Logger(YahooProvider.name);
  private readonly baseUrl = 'https://query1.finance.yahoo.com';

  private inFlight = 0;
  private readonly waiters: Array<() => void> = [];

  get isConfigured(): boolean {
    // Yahoo Finance endpoints require no API key. The provider is always
    // available as long as the network reaches query1.finance.yahoo.com.
    return true;
  }

  async getQuote(ticker: string): Promise<QuoteData> {
    const url =
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(ticker)}` +
      `?interval=1d&range=1d`;

    const release = await this.acquireSlot();
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
    } finally {
      release();
    }

    if (response.status === 404) {
      this.logger.warn(`Invalid stock symbol detected by Yahoo: ${ticker}`);
      throw new InvalidStockSymbolError(ticker);
    }

    if (!response.ok) {
      throw new Error(`Yahoo Finance error: ${response.status}`);
    }

    const data = (await response.json()) as YahooChartResponse;

    if (data.chart?.error) {
      // Treat any chart.error as an invalid/unresolvable symbol.
      this.logger.warn(
        `Yahoo returned chart.error for ${ticker}: ${data.chart.error.description ?? data.chart.error.code}`,
      );
      throw new InvalidStockSymbolError(ticker);
    }

    const result = data.chart?.result?.[0];
    const meta = result?.meta;
    if (!result || !meta || typeof meta.regularMarketPrice !== 'number') {
      this.logger.warn(`Yahoo returned no quote data for ${ticker}`);
      throw new InvalidStockSymbolError(ticker);
    }

    const bar = result.indicators?.quote?.[0];
    const lastIndex = bar?.close ? bar.close.length - 1 : -1;
    const openFromBar =
      lastIndex >= 0 && typeof bar?.open?.[lastIndex] === 'number'
        ? (bar.open![lastIndex] as number)
        : null;

    const price = meta.regularMarketPrice;
    const previousClose =
      typeof meta.previousClose === 'number'
        ? meta.previousClose
        : typeof meta.chartPreviousClose === 'number'
          ? meta.chartPreviousClose
          : price;
    const change = price - previousClose;
    const changePercent = previousClose ? (change / previousClose) * 100 : 0;

    return {
      ticker,
      price,
      open: openFromBar ?? price,
      high: meta.regularMarketDayHigh ?? price,
      low: meta.regularMarketDayLow ?? price,
      previousClose,
      change,
      changePercent,
      timestamp: meta.regularMarketTime ?? Math.floor(Date.now() / 1000),
    };
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfoResult> {
    // Derive lightweight info from the same chart endpoint. Only used as a
    // supplementary path; primary symbol metadata still flows through Finnhub
    // search.
    try {
      const url =
        `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(ticker)}` +
        `?interval=1d&range=1d`;

      const release = await this.acquireSlot();
      let response: Response;
      try {
        response = await fetch(url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { 'User-Agent': 'Mozilla/5.0' },
        });
      } finally {
        release();
      }

      if (!response.ok) {
        return { ticker, exchange: null, currency: null, name: null };
      }

      const data = (await response.json()) as YahooChartResponse;
      const meta = data.chart?.result?.[0]?.meta;
      if (!meta) {
        return { ticker, exchange: null, currency: null, name: null };
      }

      return {
        ticker,
        exchange: meta.fullExchangeName ?? meta.exchangeName ?? null,
        currency: meta.currency ?? null,
        name: meta.longName ?? meta.shortName ?? null,
      };
    } catch (error) {
      this.logger.error(
        `Error fetching Yahoo symbol info for ${ticker}:`,
        error,
      );
      return { ticker, exchange: null, currency: null, name: null };
    }
  }

  async getHistoricalData(
    symbol: string,
    from: Date,
    to: Date,
  ): Promise<OHLCVData[]> {
    const fromUnix = Math.floor(from.getTime() / 1000);
    const toUnix = Math.floor(to.getTime() / 1000);
    const url =
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(symbol)}` +
      `?interval=1d&period1=${fromUnix}&period2=${toUnix}`;

    const release = await this.acquireSlot();
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
    } finally {
      release();
    }

    if (!response.ok) {
      throw new Error(`Yahoo Finance error: ${response.status}`);
    }

    const data = (await response.json()) as YahooChartResponse;
    const result = data.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const bar = result?.indicators?.quote?.[0];
    if (!result || !timestamps || !bar) {
      this.logger.warn(`No Yahoo historical data for ${symbol}`);
      return [];
    }

    const out: OHLCVData[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const o = bar.open?.[i];
      const h = bar.high?.[i];
      const l = bar.low?.[i];
      const c = bar.close?.[i];
      const v = bar.volume?.[i];
      if (o == null || h == null || l == null || c == null || v == null) {
        continue;
      }
      out.push({
        date: new Date(timestamps[i] * 1000).toISOString().split('T')[0],
        open: o,
        high: h,
        low: l,
        close: c,
        volume: v,
      });
    }

    return out;
  }

  private acquireSlot(): Promise<() => void> {
    return new Promise((resolve) => {
      const grant = () => {
        this.inFlight++;
        resolve(() => this.releaseSlot());
      };
      if (this.inFlight < MAX_CONCURRENT_REQUESTS) {
        grant();
      } else {
        this.waiters.push(grant);
      }
    });
  }

  private releaseSlot(): void {
    this.inFlight--;
    const next = this.waiters.shift();
    if (next) next();
  }
}
