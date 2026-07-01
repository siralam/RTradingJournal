// Supported portfolio currencies. Mirrors the frontend `CURRENCY_CODES` list
// in `src/components/ds-primitives/currency-select.tsx`. On portfolio creation, one
// zero-amount Balance row is eagerly inserted per currency so write hooks
// never need a getOrCreate in the hot path.
//
// IMPORTANT: This list is also the **preemptive FX backfill set** —
// `FxBackfiller.discoverKeys` returns every non-USD entry unconditionally,
// so any currency added here is auto-backfilled by the regular tick on the
// next deploy. New entries MUST be Frankfurter-supported (ECB-published),
// else the rate-limited Alpha Vantage fallback fires for every history
// fetch and the deploy-tick gets throttled. Today every entry is
// ECB-covered, so Alpha Vantage is dormant — keep it that way.
export const SUPPORTED_CURRENCIES = [
  'AUD',
  'CAD',
  'CHF',
  'CNY',
  'EUR',
  'GBP',
  'HKD',
  'JPY',
  'USD',
] as const;

export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const DEFAULT_PORTFOLIO_NAME = 'default';
export const DEFAULT_PORTFOLIO_CURRENCY: SupportedCurrency = 'USD';
export const DEFAULT_R_PERCENTAGE = '1.0';
