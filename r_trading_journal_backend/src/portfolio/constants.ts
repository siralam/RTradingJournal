// Supported portfolio currencies. Mirrors the frontend `CURRENCY_CODES` list
// in `src/components/ui/currency-select.tsx`. On portfolio creation, one
// zero-amount Balance row is eagerly inserted per currency so write hooks
// never need a getOrCreate in the hot path.
export const SUPPORTED_CURRENCIES = [
  'AUD',
  'CAD',
  'CHF',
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
