import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  MarketDataProvider,
  QuoteData,
  SymbolInfoResult,
  parseQuoteVintage,
} from './market-data-provider.interface';
import { InvalidStockSymbolError } from '../errors/invalid-stock-symbol.error';
import {
  isPenceQuote,
  normalizeQuoteCurrency,
  PENCE_PER_POUND,
} from '../../common/pence-quote';
import { isUsClassShareSymbol, usClassShareDashForm } from '../symbol-venue';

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

interface YahooDividendEvent {
  date?: number;
  amount?: number; // per-share cash dividend in the instrument's quote currency
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: YahooChartMeta;
      indicators?: YahooChartIndicators;
      timestamp?: number[];
      events?: {
        splits?: Record<string, YahooSplitEvent>;
        dividends?: Record<string, YahooDividendEvent>;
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

export interface DividendEvent {
  /** ISO yyyy-mm-dd (exchange-local) — the ex-dividend date. */
  date: string;
  /**
   * Per-share cash dividend in the instrument's quote currency, as a plain
   * decimal **string** (decimal contract: never an IEEE-754 number into the
   * numeric column). Yahoo's double is its own fidelity ceiling.
   */
  amount: string;
}

export interface DailyHistory {
  /**
   * Quote currency from chart meta, or null if absent. Pence-quoted (GBp/GBX)
   * responses are normalized before this leaves the provider: currency reads
   * `GBP` and every close/dividend amount is already ÷100 — `GBp` never
   * crosses this boundary.
   */
  currency: string | null;
  bars: DailyBar[];
  splits: SplitEvent[];
  dividends: DividendEvent[];
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_CONCURRENT_REQUESTS = 5;

// LSE pence normalization — this provider is the single GBp→GBP PRICE choke
// point: every money value in a pence-quoted (GBp/GBX) response divides by
// PENCE_PER_POUND exactly once before leaving the provider, and the reported
// currency becomes GBP. Nothing downstream (Redis quote cache,
// stock_price_history, dividend_history, NAV sweep, import resolution) ever
// sees a pence value, and nothing else may apply this division again: a
// second ÷100 anywhere is a silent 100× error. Split ratios are unit-free
// and are NOT scaled. Rationale + the GBp-vs-GBX matching rules live in
// common/pence-quote.ts.
//
// Accepted residual: on the rare occasion Yahoo mislabels GBp↔GBP for an
// instrument, the affected fetch is 100× off until the next fetch
// self-corrects; there is deliberately no stored pence flag to reconcile
// against.

/**
 * Translate the app's canonical symbol into Yahoo's chart-API convention.
 *
 * HK numeric codes are stored leading-zero-STRIPPED (`700.HK`, `5.HK`, `1.HK`) —
 * the form Finnhub search + CSV import + manual entry all produce, so the asset
 * master stays duplicate-free. But Yahoo's chart API only resolves the **4-digit
 * zero-padded** form: `700.HK` / `5.HK` / `1.HK` 404, while `0700.HK` / `0005.HK`
 * / `0001.HK` — and any code already ≥ 4 digits (`9988.HK`, the `80700.HK` RMB
 * counter) — resolve. So pad the numeric part to a minimum of 4 digits for `.HK`
 * symbols.
 *
 * US class shares are stored in Finnhub's dot notation (`BRK.B`) but Yahoo
 * wants the dash form (`BRK-B`) — translated when the string itself proves the
 * suffix is a share class, not a venue (ADR-56). The `V` collision (`MKC.V`,
 * NYSE class share vs TSX Venture's suffix) is string-undecidable; the
 * historical backfiller resolves it from the stored venue and passes the dash
 * form in directly (already-dashed symbols pass through unchanged here).
 *
 * Every other symbol (US bare, `2330.TW`, `VOD.L`, crypto) is returned
 * unchanged — this is the per-provider translation of the shared canonical key
 * the `MarketDataProvider` contract prescribes (each provider owns its own
 * ticker convention).
 */
export function toYahooSymbol(canonical: string): string {
  const m = /^(\d+)\.HK$/.exec(canonical);
  if (m) return `${m[1].padStart(4, '0')}.HK`;
  if (isUsClassShareSymbol(canonical)) return usClassShareDashForm(canonical);
  return canonical;
}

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
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(toYahooSymbol(ticker))}` +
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

    // Pence-quoted (GBp/GBX) responses are normalized to GBP at this single
    // choke point — every money field below divides by the same divisor
    // exactly once (see the PENCE_PER_POUND note above).
    const divisor = isPenceQuote(meta.currency) ? PENCE_PER_POUND : 1;

    const bar = result.indicators?.quote?.[0];
    const lastIndex = bar?.close ? bar.close.length - 1 : -1;
    const openFromBar =
      lastIndex >= 0 && typeof bar?.open?.[lastIndex] === 'number'
        ? bar.open[lastIndex] / divisor
        : null;

    const price = meta.regularMarketPrice / divisor;
    // The genuine prior close from Yahoo, or null when neither field is present.
    const priorClose =
      typeof meta.previousClose === 'number'
        ? meta.previousClose / divisor
        : typeof meta.chartPreviousClose === 'number'
          ? meta.chartPreviousClose / divisor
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
      high:
        typeof meta.regularMarketDayHigh === 'number'
          ? meta.regularMarketDayHigh / divisor
          : price,
      low:
        typeof meta.regularMarketDayLow === 'number'
          ? meta.regularMarketDayLow / divisor
          : price,
      previousClose,
      change,
      changePercent,
      // Quote vintage, never fabricated: a missing `regularMarketTime` used to
      // fall back to `Date.now()`, which made a frozen or pre-open quote look
      // freshly printed. Downstream (ADR-76) dates a written bar from this, so
      // an invented vintage would date it to the wrong session. This is the
      // timestamp OF `regularMarketPrice` — the very field `price` comes from —
      // so the pair is internally consistent by construction.
      timestamp: this.vintageOrWarn(ticker, meta.regularMarketTime),
    };
  }

  /**
   * Quote vintage, with one operational distinction the pure parser cannot make.
   *
   * `null` is the normal answer when a provider simply supplies no vintage, so a
   * silent null tells an operator nothing. A NON-NULL value that we refuse is a
   * different event entirely — it means the provider sent something we do not
   * understand (a unit change, a new sentinel), and if that starts happening at
   * scale the ADR-76 provisional-close writer quietly stops producing bars with
   * nothing in the logs to separate it from "markets are quiet". Warn on that
   * case only.
   */
  private vintageOrWarn(ticker: string, raw: unknown): number | null {
    const parsed = parseQuoteVintage(raw);
    if (parsed === null && raw !== undefined && raw !== null) {
      this.logger.warn(
        `Unusable quote vintage for ${ticker}: ${JSON.stringify(raw)} — price kept, vintage dropped`,
      );
    }
    return parsed;
  }

  async getSymbolInfo(ticker: string): Promise<SymbolInfoResult> {
    // Derive lightweight info from the same chart endpoint. Only used as a
    // supplementary path; primary symbol metadata still flows through Finnhub
    // search.
    try {
      const url =
        `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(toYahooSymbol(ticker))}` +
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
        // Pence unit collapsed to GBP — GBp must never leave the provider.
        currency: normalizeQuoteCurrency(meta.currency ?? null),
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

  /**
   * Daily raw closes + split events + dividend events + quote currency over
   * [from, to] in a single `v8/finance/chart` call (`interval=1d&events=div|split`).
   * Used by the historical backfill. `indicators.quote[0].close` is the
   * unadjusted close (design stores raw prices; splits are applied on the
   * quantity side; dividends are reinvested at read time for benchmark total
   * return — ADR-47). Returns empty bars/splits/dividends (currency null) when
   * Yahoo has no data — never throws for an unknown/empty symbol so the
   * backfiller can mark it cleanly.
   */
  async getDailyHistory(
    symbol: string,
    from: Date,
    to: Date,
  ): Promise<DailyHistory> {
    const fromUnix = Math.floor(from.getTime() / 1000);
    const toUnix = Math.floor(to.getTime() / 1000);
    // `div%7Csplit` = `div|split`: one call returns both dividend and split
    // events alongside the raw bars (the `|` must be URL-encoded).
    const url =
      `${this.baseUrl}/v8/finance/chart/${encodeURIComponent(toYahooSymbol(symbol))}` +
      `?interval=1d&period1=${fromUnix}&period2=${toUnix}&events=div%7Csplit`;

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
      return { currency: null, bars: [], splits: [], dividends: [] };
    }

    // Pence-quoted (GBp/GBX) history is normalized to GBP at this single
    // choke point: closes and dividend amounts divide by 100 exactly once,
    // split ratios are unit-free and untouched, and the reported currency
    // becomes GBP (see the PENCE_PER_POUND note above).
    const rawCurrency = result.meta?.currency ?? null;
    const pence = isPenceQuote(rawCurrency);
    const currency = pence ? 'GBP' : rawCurrency;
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
      const close = new Prisma.Decimal(c);
      bars.push({
        date: unixToIsoDate(timestamps[i], gmtoffset),
        // Normalise to a plain decimal string (no exponent); the double is
        // Yahoo's own fidelity ceiling. Pence closes become GBP here (exact
        // decimal division — never float).
        close: (pence ? close.div(PENCE_PER_POUND) : close).toFixed(),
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

    const dividends: DividendEvent[] = [];
    const dividendMap = result.events?.dividends ?? {};
    for (const ev of Object.values(dividendMap)) {
      // Require a finite positive amount. The `typeof` guards reject absent /
      // non-numeric fields; the `> 0` check then drops Yahoo's occasional
      // 0-amount placeholder rows AND any NaN/negative (NaN > 0 is false — the
      // typeof check does NOT catch NaN, since typeof NaN === 'number'). A
      // malformed amount is skipped, never fabricated.
      if (typeof ev.date !== 'number' || typeof ev.amount !== 'number') {
        continue;
      }
      if (!(ev.amount > 0)) continue;
      const amount = new Prisma.Decimal(ev.amount);
      dividends.push({
        // Same gmtoffset shift as splits/bars → exchange-local ex-date, so the
        // dividend aligns with its price bars (design §6.1).
        date: unixToIsoDate(ev.date, gmtoffset),
        // Normalise to a plain decimal string (no exponent); the double is
        // Yahoo's own fidelity ceiling (decimal contract — never bind a float).
        // Pence dividend amounts become GBP here, same divisor as the closes.
        amount: (pence ? amount.div(PENCE_PER_POUND) : amount).toFixed(),
      });
    }

    return { currency, bars, splits, dividends };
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
