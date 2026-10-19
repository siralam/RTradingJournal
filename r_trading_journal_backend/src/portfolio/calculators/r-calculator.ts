import { Decimal, HUNDRED } from '../../common/decimal';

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
 * Works for both directions via the signed-quantity model. For a SHORT
 * (quantity < 0) the stop sits *above* entry, so (currentPrice − stopLoss) is
 * negative and the negative quantity flips it back positive — the R distance
 * to the stop comes out positive, going negative once price breaches the stop,
 * exactly mirroring the long case.
 *
 * Returns null when a required input is missing / non-positive:
 *   - stopLoss is null
 *   - currentPrice is null or ≤ 0
 *   - quantity = 0 (flat / closed position)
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
  if (quantity.isZero()) return null;
  if (!rValue.gt(0)) return null;
  return currentPrice.minus(stopLoss).times(quantity).times(fxRate).div(rValue);
}

/**
 * Intended position size at entry, expressed in R units.
 * Formula: (initialEntry − initialStopLoss) × quantity × fxRate / rValue.
 *
 * Uses the initial entry price (the price of the first transaction that opened
 * the position) rather than a running weighted average, so that taking partial
 * profit or scaling in does not retroactively shift the position-size measure.
 *
 * Works for both directions via the signed-quantity model. For a SHORT
 * (quantity < 0) the stop sits *above* entry, so (initialEntry − initialStopLoss)
 * is negative and the negative quantity flips it back positive — the intended
 * risk comes out as a positive number of R, same as a long.
 *
 * A stop on the WRONG side of entry (long: stop above entry; short: stop below)
 * yields a negative result. That value is surfaced as-is (not suppressed): the
 * sign tells the caller the stop defines no downside risk, and the open-positions
 * table / detail dialog render it verbatim so the user can spot the misconfigured
 * stop. The only null cases are the missing/degenerate inputs below.
 *
 * Returns null when a required input is missing / degenerate:
 *   - initialStopLoss is null
 *   - initialEntry is null or ≤ 0
 *   - quantity = 0 (flat / closed position)
 *   - rValue ≤ 0
 */
export function computePositionSizeInR(
  initialEntry: Decimal | null,
  initialStopLoss: Decimal | null,
  quantity: Decimal,
  fxRate: Decimal,
  rValue: Decimal,
): Decimal | null {
  if (!initialStopLoss) return null;
  if (!initialEntry || !initialEntry.gt(0)) return null;
  if (quantity.isZero()) return null;
  if (!rValue.gt(0)) return null;
  return initialEntry
    .minus(initialStopLoss)
    .times(quantity)
    .times(fxRate)
    .div(rValue);
}
