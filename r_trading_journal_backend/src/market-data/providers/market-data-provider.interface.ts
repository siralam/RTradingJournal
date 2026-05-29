export interface QuoteData {
  ticker: string;
  price: number;
  open: number;
  high: number;
  low: number;
  previousClose: number;
  // Absolute and percent change. Both null when the provider did not supply a
  // usable previous close — never fabricated as 0 (0 is a real, meaningful
  // change). `changePercent` is the percent figure (e.g. 0.95 = 0.95%); the
  // egress boundary converts it to a decimal-string fraction.
  change: number | null;
  changePercent: number | null;
  timestamp: number;
}

export interface SymbolInfoResult {
  ticker: string;
  exchange: string | null;
  currency: string | null;
  name: string | null;
}

export interface SymbolSearchMatch {
  symbol: string; // Canonical exchange-qualified symbol, e.g. "AAPL", "AAPL.MX"
  displaySymbol: string; // Human-friendly form
  description: string; // Company name
  type: string; // e.g. "Common Stock", "ETP"
}

export interface OHLCVData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Contract for any market-data provider.
 *
 * All `symbol` / `ticker` parameters are the **canonical exchange-qualified
 * symbol** as stored on `Position.canonicalSymbol` (e.g. `"AAPL"`, `"2828.HK"`,
 * `"2330.TW"`). Each provider is responsible for translating this canonical
 * form into whatever shape its upstream API expects. Today both Finnhub and
 * Yahoo accept the canonical form verbatim, so the translation is identity;
 * if a future provider needs a different shape (different suffix scheme,
 * numeric IDs, MIC codes, etc.), the per-provider translation lives inside
 * that provider class — callers above this layer never see provider-specific
 * shapes.
 */
export interface MarketDataProvider {
  getQuote(canonicalSymbol: string): Promise<QuoteData>;
  getSymbolInfo(canonicalSymbol: string): Promise<SymbolInfoResult>;
  getHistoricalData(
    canonicalSymbol: string,
    from: Date,
    to: Date,
  ): Promise<OHLCVData[]>;
}

export const MARKET_DATA_PROVIDER = 'MARKET_DATA_PROVIDER';
