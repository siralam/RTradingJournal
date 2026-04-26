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
