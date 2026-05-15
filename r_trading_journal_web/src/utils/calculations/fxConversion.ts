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
