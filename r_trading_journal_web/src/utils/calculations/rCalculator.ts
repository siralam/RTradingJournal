import { Decimal, HUNDRED } from '../decimal';

/**
 * rValue = NAV × rPercentage / 100. NAV and rValue are in the user's base currency.
 */
export function computeRValue(nav: Decimal, rPercentage: Decimal): Decimal {
  return nav.times(rPercentage).div(HUNDRED);
}

/**
 * Risk in R units for an open position at the current price against the current stop.
 * Formula: (currentPrice − stopLoss) × quantity × fxRate / rValue.
 * The sign is preserved: a negative result indicates the position has moved past the stop.
 *
 * Returns null when a required input is missing / non-positive:
 *   - stopLoss is null
 *   - currentPrice is null or ≤ 0
 *   - quantity ≤ 0 (closed or empty position)
 *   - rValue ≤ 0 (NAV or rPercentage is zero)
 */
export function computeRiskInR(
  currentPrice: Decimal | null,
  stopLoss: Decimal | null,
  quantity: Decimal,
  fxRate: Decimal,
  rValue: Decimal,
): Decimal | null {
  if (!stopLoss) return null;
  if (!currentPrice || !currentPrice.gt(0)) return null;
  if (!quantity.gt(0)) return null;
  if (!rValue.gt(0)) return null;
  return currentPrice.minus(stopLoss).times(quantity).times(fxRate).div(rValue);
}

/**
 * Intended position size at entry, expressed in R units.
 * Formula: (avgEntry − initialStopLoss) × quantity × fxRate / rValue.
 *
 * Returns null when a required input is missing / non-positive:
 *   - initialStopLoss is null
 *   - avgEntry ≤ 0
 *   - quantity ≤ 0
 *   - rValue ≤ 0
 */
export function computePositionSizeInR(
  avgEntry: Decimal,
  initialStopLoss: Decimal | null,
  quantity: Decimal,
  fxRate: Decimal,
  rValue: Decimal,
): Decimal | null {
  if (!initialStopLoss) return null;
  if (!avgEntry.gt(0)) return null;
  if (!quantity.gt(0)) return null;
  if (!rValue.gt(0)) return null;
  return avgEntry
    .minus(initialStopLoss)
    .times(quantity)
    .times(fxRate)
    .div(rValue);
}
