import type { Decimal } from '../decimal.js';

/**
 * Inputs to the performance maths. Both apps fill these from the same API
 * responses: the web after parsing the JSON, the backend from its own reads.
 */

/**
 * One day of the historical equity curve (`GET /portfolio/nav/history`), in
 * the portfolio base currency. `pnl` is cumulative NAV-identity P&L since
 * inception (NAV − net external contributions to date) — the performance
 * maths derives daily TWRR sub-period factors from consecutive points
 * (`1 + Δpnl/prevNav`, ADR-39).
 */
export interface NavHistoryPoint {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  nav: Decimal;
  pnl: Decimal;
}

/**
 * One day of a TAG BASKET series (`GET /portfolio/nav/history?tag=`). `nav` is
 * the basket's gross exposure (no cash), `pnl` the basket P&L (ADR-46).
 */
export interface BasketHistoryPoint extends NavHistoryPoint {
  /**
   * Running total, in base currency, of the exposure opened by the basket's
   * trades up to this day. A basket holds no cash, so money bought on a day is
   * not in the previous day's `nav`; the day's return base adds the change in
   * this total (ADR-46 amendment).
   */
  openedExposureToDate: Decimal;
}

/**
 * Daily close series for one whitelisted benchmark
 * (`GET /market/benchmark-history`). Closes are in the benchmark's own quote
 * currency — the maths works on unit-less % returns, so the currency never
 * matters (ADR-22). Gap days (weekend / holiday / backfill gap) are absent.
 */
export interface BenchmarkHistorySeries {
  symbol: string;
  points: Array<{ date: string; close: Decimal }>;
}
