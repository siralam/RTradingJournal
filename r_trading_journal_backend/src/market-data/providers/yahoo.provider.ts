import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
  gmtoffset?: number; // seconds east of UTC for the instrument's exchange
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

interface YahooSplitEvent {
  date?: number;
  numerator?: number;
  denominator?: number;
  splitRatio?: string;
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: YahooChartMeta;
      indicators?: YahooChartIndicators;
      timestamp?: number[];
      events?: {
        splits?: Record<string, YahooSplitEvent>;
      };
    }> | null;
    error?: { code?: string; description?: string } | null;
  };
}

export interface DailyBar {
  /** ISO yyyy-mm-dd (exchange-local trading day). */
  date: string;
  /**
   * Raw (unadjusted) close in the instrument's quote currency, as a plain
   * decimal **string** (decimal contract: never an IEEE-754 number into the
   * numeric column). Yahoo's double is its own fidelity ceiling.
   */
  close: string;
}

export interface SplitEvent {
  /** ISO yyyy-mm-dd (exchange-local) — adjustment applies from this day forward. */
  date: string;
  /** numerator / denominator as a decimal string (forward > 1, reverse < 1). */
  ratio: string;
}

export interface DailyHistory {
  /** Quote currency from chart meta, or null if absent. */
  currency: string | null;
  bars: DailyBar[];
  splits: SplitEvent[];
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
        ? bar.open[lastIndex]
        : null;

    const price = meta.regularMarketPrice;
    // The genuine prior close from Yahoo, or null when neither field is present.
    const priorClose =
      typeof meta.previousClose === 'number'
        ? meta.previousClose
        : typeof meta.chartPreviousClose === 'number'
          ? meta.chartPreviousClose
          : null;
    // `previousClose` (numeric field) keeps its legacy fallback-to-price
    // behaviour for the single-ticker DTO. `change` / `changePercent` are
    // honest: null when there is no genuine prior close (or it is 0), never a
    // fabricated flat 0.
    const previousClose = priorClose ?? price;
    // A null OR zero prior close is not a meaningful baseline, so both the
    // absolute and percent change are null (not a fabricated figure). Guarding
    // both on the same condition also keeps them consistent with each other.
    const hasBaseline = priorClose != null && priorClose !== 0;
    const change = hasBaseline ? price - priorClose : null;
    const changePercent = hasBaseline
      ? ((price - priorClose) / priorClose) * 100
      : null;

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

  /**
   * Daily raw closes + split events + quote currency over [from, to] in a
   * single `v8/finance/chart` call (`interval=1d&events=split`). Used by the
   * historical backfill. `indicators.quote[0].close` is the unadjusted close
   * (design stores raw prices; splits are applied on the quantity side).
   * Returns empty bars/splits (currency null) when Yahoo has no data — never
   * throws for an unknown/empty symbol so the backfiller can mark it cleanly.
   */
  async getDailyHistory(
    symbol: string,
    from: Date,
    to: Date,
  ): Promise<DailyHistory> {
    const fromUnix = Math.floor(from.getTime() / 1000);
    const toUnix = Math.floor(to.getTime() / 1000);
    const url =
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(symbol)}` +
      `?interval=1d&period1=${fromUnix}&period2=${toUnix}&events=split`;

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
    if (!result) {
      this.logger.warn(`No Yahoo history for ${symbol}`);
      return { currency: null, bars: [], splits: [] };
    }

    const currency = result.meta?.currency ?? null;
    // Yahoo timestamps are epoch seconds; daily bars are at exchange-local
    // market open and split events at exchange-local midnight. Shifting by the
    // exchange gmtoffset before formatting yields the correct *exchange-local*
    // calendar day — critical for east-of-UTC exchanges (e.g. 2330.TW,
    // 2828.HK) where a UTC-formatted date would land one day early and
    // mis-align a split exDate against its price bar (design §6.1 replay).
    const gmtoffset = result.meta?.gmtoffset ?? 0;
    const timestamps = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];

    const bars: DailyBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (c == null) continue;
      bars.push({
        date: unixToIsoDate(timestamps[i], gmtoffset),
        // Normalise to a plain decimal string (no exponent); the double is
        // Yahoo's own fidelity ceiling.
        close: new Prisma.Decimal(c).toFixed(),
      });
    }

    const splits: SplitEvent[] = [];
    const splitMap = result.events?.splits ?? {};
    for (const ev of Object.values(splitMap)) {
      if (
        typeof ev.date !== 'number' ||
        typeof ev.numerator !== 'number' ||
        typeof ev.denominator !== 'number' ||
        ev.denominator === 0
      ) {
        continue;
      }
      splits.push({
        date: unixToIsoDate(ev.date, gmtoffset),
        // Exact rational division to a decimal string (avoids 1/3-style
        // float error); numerator/denominator are integers from Yahoo.
        ratio: new Prisma.Decimal(ev.numerator).div(ev.denominator).toFixed(),
      });
    }

    return { currency, bars, splits };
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

function unixToIsoDate(unixSeconds: number, gmtoffsetSeconds = 0): string {
  // Shift into exchange-local time, then read the UTC calendar day so the
  // result is the trading day as the exchange sees it.
  return new Date((unixSeconds + gmtoffsetSeconds) * 1000)
    .toISOString()
    .split('T')[0];
}
