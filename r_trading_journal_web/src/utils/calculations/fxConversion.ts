import { Decimal } from '../decimal';

export function toBaseCurrency(
  value: Decimal,
  currency: string,
  baseCurrency: string,
  fxRates: Record<string, number> | null,
): Decimal | null {
  if (currency === baseCurrency) return value;
  if (!fxRates || fxRates[currency] === undefined) return null;
  return value.times(fxRates[currency]);
}

/**
 * Inverse of {@link toBaseCurrency}: convert a base-currency `value` INTO
 * `currency`. `fxRates[currency]` is the base value of one unit of `currency`
 * (so `amount * rate = base`), hence base → currency is `value / rate`.
 *
 * Returns `null` (never a fabricated 0) when the rate is missing or zero — a
 * zero rate would otherwise yield Infinity. `currency === baseCurrency` is a 1:1
 * pass-through, so this works even with `fxRates === null` for a base-currency
 * position.
 */
export function fromBaseCurrency(
  value: Decimal,
  currency: string,
  baseCurrency: string,
  fxRates: Record<string, number> | null,
): Decimal | null {
  if (currency === baseCurrency) return value;
  if (!fxRates) return null;
  const rate = fxRates[currency];
  if (rate === undefined || rate === 0) return null;
  return value.div(rate);
}
