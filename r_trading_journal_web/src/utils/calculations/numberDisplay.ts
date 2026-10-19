import { Decimal, formatDecimal } from '../decimal';

/**
 * Legacy helper — uses formatDecimal under the hood with the old default
 * (trim trailing zeros, up to 8 dp, no grouping).
 */
export function formatNumberClean(
  value: Decimal | string | number | null | undefined,
  maxDecimals: number = 8,
): string {
  if (value === null || value === undefined || value === '') return '--';
  const d = value instanceof Decimal ? value : new Decimal(value);
  if (d.isZero()) return '0';
  return formatDecimal(d, { minDp: 0, maxDp: maxDecimals, grouping: false });
}

/**
 * Compact price formatter: keeps the first N significant digits so large
 * tickers (BTC ~ 101,123) render concisely while tiny prices (0.00012345)
 * still show useful precision. Uses thousands grouping for readability.
 */
export function formatPriceCompact(
  value: Decimal | string | number | null | undefined,
  sigDigits: number = 6,
): string {
  if (value === null || value === undefined || value === '') return '--';
  const d = value instanceof Decimal ? value : new Decimal(value);
  if (d.isZero()) return '0';
  // For values >= 1,000,000 keep full integer precision — sig-fig rounding
  // would discard meaningful magnitude (e.g. 1,234,567 → 1,230,000) — but drop
  // the decimals: at that size they add no meaning and can be very long (a
  // diluted cost of a tiny leftover quantity, ADR-77, has many decimals).
  const rounded = d.abs().gte(1_000_000)
    ? d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    : d.toSignificantDigits(sigDigits, Decimal.ROUND_HALF_UP);
  return formatDecimal(rounded, { minDp: 0, maxDp: 30, grouping: true });
}

/**
 * Formats a closed-position Return-in-R multiple as e.g. "+2.3R" / "−1.5R" /
 * "0.0R" (1 dp, explicit sign, U+2212 minus). `--` when null/undefined (the
 * R-multiple is unavailable, e.g. FX missing or no R configured).
 */
export function formatReturnR(value: Decimal | null | undefined): string {
  if (value === null || value === undefined) return '--';
  const sign = value.gt(0) ? '+' : value.lt(0) ? '−' : '';
  return `${sign}${value.abs().toFixed(1)}R`;
}
