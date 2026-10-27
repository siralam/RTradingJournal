import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MarketDataProvider,
  QuoteData,
  SymbolInfoResult,
  SymbolSearchMatch,
  parseQuoteVintage,
} from './market-data-provider.interface';
import { InvalidStockSymbolError } from '../errors/invalid-stock-symbol.error';
import { normalizeQuoteCurrency } from '../../common/pence-quote';

interface FinnhubQuoteResponse {
  c: number; // current price
  d: number | null; // change (null before market opens)
  dp: number | null; // percent change (null before market opens)
  h: number; // high
  l: number; // low
  o: number; // open
  pc: number; // previous close
  // Quote vintage in unix seconds. Optional on the wire: Finnhub answers 0
  // for a symbol with no trade record, and omits it for some responses.
  t?: number | null;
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

const FETCH_TIMEOUT_MS = 10_000;
// The bulk symbol-list response is large (the whole US universe, ~25-30k rows,
// a few MB), so it gets a longer read budget than a single-symbol call.
const LIST_FETCH_TIMEOUT_MS = 30_000;
/** The longest one Finnhub call can take before its timeout stops it. The
 * rate limiter uses it to know when a call that never reported back is over. */
export const FINNHUB_LONGEST_CALL_MS = Math.max(
  FETCH_TIMEOUT_MS,
  LIST_FETCH_TIMEOUT_MS,
);

/**
 * One row of the Finnhub `/stock/symbol?exchange=…` bulk listing. Richer than a
 * `/search` match — it carries `currency` + `mic` (primary-exchange MIC), which
 * the daily universe enumeration uses.
 *
 * Only `symbol` (the identity) is guaranteed non-empty. Every OTHER field is
 * nullable: Finnhub emits `mic: ""` / `currency: ""` for OTC / not-fully-listed
 * rows, and can omit `description`. Those empties are normalized to `null` (the
 * "unavailable" marker — never a fabricated sentinel, CLAUDE.md convention #14),
 * so a nameless row is INGESTED with `name = null` (the backfill-pending
 * marker, refined later by Yahoo) rather than dropped — the enumeration wants
 * coverage. `type` defaults to `""` when omitted so it simply fails the
 * caller's stock-like whitelist. The caller filters by `type` + maps to our
 * Exchange table.
 */
export interface StockSymbolListing {
  symbol: string; // Canonical exchange-qualified symbol, e.g. "AAPL" (non-empty)
  displaySymbol: string | null; // Human-friendly form; null when omitted/empty
  description: string | null; // Company name; null when omitted/empty
  type: string; // e.g. "Common Stock", "ETP" (same vocabulary as /search); "" when omitted
  currency: string | null; // Trading currency, e.g. "USD"; null when omitted/empty
  mic: string | null; // Primary exchange MIC, e.g. "XNGS"; null when omitted/empty
}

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
      // Quote vintage (see QuoteData.timestamp). Verified 2026-09-12 with every
      // market closed: `t` reported the prior session's close instant
      // (2026-09-11 20:00 UTC), not the wall clock — the same semantics as
      // Yahoo's `regularMarketTime`, which matters because Finnhub serves every
      // US symbol.
      timestamp: this.vintageOrWarn(ticker, data.t),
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
        // Pence label (GBp/GBX) collapses to GBP — GBp must never leave a
        // provider (see common/pence-quote.ts). Label only: Finnhub's free tier
        // cannot quote non-US symbols, so no pence PRICE can arrive here.
        currency: normalizeQuoteCurrency(data.currency || null),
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

  /**
   * Bulk-list every symbol on an exchange via `/stock/symbol?exchange=…`. One
   * call returns the whole universe with `symbol` / `description` (name) /
   * `currency` / `mic` / `type`. Free tier covers `exchange=US` only (non-US
   * exchanges require a paid plan — see MARKET_DATA.md). Returns raw rows; the caller
   * filters by `type` and maps to our Exchange table.
   *
   * The caller is responsible for consuming a rate-limiter slot BEFORE calling
   * this (the `bulk` lane) — the provider stays limiter-agnostic, mirroring
   * `searchSymbols` / `getQuote`.
   */
  async listSymbols(exchange: string): Promise<StockSymbolListing[]> {
    if (!this.apiKey) {
      throw new Error('Finnhub API key not configured');
    }

    const url = `${this.baseUrl}/stock/symbol?exchange=${encodeURIComponent(exchange)}&token=${this.apiKey}`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(LIST_FETCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Finnhub API error: ${response.status}`);
    }

    const data = (await response.json()) as Array<{
      symbol?: string;
      displaySymbol?: string;
      description?: string;
      type?: string;
      currency?: string;
      mic?: string;
    }>;

    // A non-empty string is the only usable value; empty / omitted → null (the
    // "unavailable" marker, never a fabricated sentinel — CLAUDE.md #14).
    const strOrNull = (v: unknown): string | null =>
      typeof v === 'string' && v.trim() !== '' ? v : null;

    return (
      (Array.isArray(data) ? data : [])
        // Only the identity `symbol` is required; a missing name/type/currency is
        // fine (a nameless symbol is still a valid StockAsset row).
        .filter((r) => typeof r.symbol === 'string' && r.symbol.trim() !== '')
        .map((r) => ({
          symbol: (r.symbol as string).trim(),
          displaySymbol: strOrNull(r.displaySymbol),
          description: strOrNull(r.description),
          // "" (not null) so the row simply fails the caller's stock-like filter.
          type: typeof r.type === 'string' ? r.type : '',
          currency: strOrNull(r.currency),
          mic: strOrNull(r.mic),
        }))
    );
  }
}
