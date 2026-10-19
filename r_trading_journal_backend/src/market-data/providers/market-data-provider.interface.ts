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
  /**
   * **Quote vintage** — the provider's own "this price was printed at" epoch
   * (seconds), NOT when we fetched it. `null` when the provider did not supply
   * one: never substituted with `Date.now()`, because a fabricated vintage is
   * indistinguishable from a real one and silently defeats every staleness
   * check downstream (never-fabricate rule, ADR-06 / convention 14).
   *
   * Load-bearing for the provisional-close writer (ADR-76): the settled bar a
   * live price is written under is dated from THIS, so a frozen provider, a
   * pre-open fetch, or a market holiday all attribute to the session the price
   * was really printed in instead of to the day we happened to ask.
   */
  timestamp: number | null;
}

/**
 * Maximum a provider's quote vintage may run ahead of our clock before we
 * refuse it. Small, deliberate: a real "printed at" instant is in the past, and
 * the only legitimate reason to see the future is clock skew between the
 * provider and us.
 */
const VINTAGE_FUTURE_SKEW_SECONDS = 5 * 60;

/**
 * How far in the PAST a quote vintage may plausibly sit. Measured in YEARS on
 * purpose: this bound answers "is this a timestamp at all", never "is this
 * fresh enough to act on".
 *
 * The distinction is load-bearing. A vintage is a last-PRINT time, so a
 * suspended or halted listing — or a genuinely illiquid foreign one — can go
 * weeks or months between prints and still be reporting the truth. Those are
 * exactly the thin-liquidity names ADR-76 exists to serve (`2800.HK` /
 * `2828.HK`), so a month-scale bound here would discard the real vintage of the
 * population the feature was written for, collapse it into the same `null` the
 * provider uses for "I have none", and make the writer skip that ticker
 * permanently. Freshness belongs to the consumer, which knows the session
 * calendar; all this needs to separate is ~1970 garbage from old-but-real.
 */
const VINTAGE_MAX_AGE_SECONDS = 10 * 365 * 24 * 60 * 60;

/**
 * Normalise a provider-supplied quote vintage to usable epoch **seconds**, or
 * `null`.
 *
 * One rule, one place: both stock providers answer this question and both feed
 * the same downstream date logic, so a divergence between them would show up as
 * bars filed under the wrong session for one provider's venues only. The
 * seconds→ISO conversion that completes the rule lives at the single cache
 * writer.
 *
 * Rejected answers, each a real provider behaviour rather than a hypothetical:
 *  - absent / non-numeric / non-finite — Yahoo omits `regularMarketTime` for
 *    some listings.
 *  - `0` and every other implausibly-old value. Rejecting only `0` (Finnhub's
 *    answer for a symbol it holds no trade record for) would be arbitrary:
 *    `t: 1` dates a bar to 1970-01-01 just as surely and is just as broken, so
 *    the bound is on the whole class, not on the one sentinel we have seen.
 *  - **milliseconds** — an epoch-ms value is a perfectly valid number that
 *    silently becomes a year-55850 date instead of failing, so it would
 *    mis-file rather than error. Anything beyond the skew bound is refused.
 *  - future beyond `VINTAGE_FUTURE_SKEW_SECONDS` — cannot be a print that has
 *    already happened.
 *
 * This is untrusted third-party input on a path that ends at a date column, so
 * the check is a trust boundary, not a formality: an out-of-range value reaching
 * `new Date(...).toISOString()` throws `RangeError`, and on the position-create
 * prime path that surfaces as a failed position creation.
 */
export function parseQuoteVintage(
  raw: unknown,
  now: Date = new Date(),
): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (raw > nowSeconds + VINTAGE_FUTURE_SKEW_SECONDS) return null;
  if (raw < nowSeconds - VINTAGE_MAX_AGE_SECONDS) return null;
  return raw;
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
}

export const MARKET_DATA_PROVIDER = 'MARKET_DATA_PROVIDER';
