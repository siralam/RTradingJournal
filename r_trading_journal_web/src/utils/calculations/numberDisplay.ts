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
  // would discard meaningful magnitude (e.g. 1,234,567 → 1,230,000).
  const rounded = d.abs().gte(1_000_000)
    ? d
    : d.toSignificantDigits(sigDigits, Decimal.ROUND_HALF_UP);
  return formatDecimal(rounded, { minDp: 0, maxDp: 30, grouping: true });
}
