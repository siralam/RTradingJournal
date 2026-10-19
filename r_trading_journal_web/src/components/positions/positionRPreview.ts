import { Decimal } from '../../utils/decimal';

// Pure helpers behind the position detail dialog's live "R" previews (position
// size in R / current risk in R), extracted so the currency-sensitive logic is
// unit-testable in isolation. The dialog wraps each in a `useMemo` and supplies
// the position-currency Decimals; these functions never touch React.
//
// All money/quantity inputs are in the POSITION's own currency, EXCEPT `nav`
// (the portfolio NAV, in BASE currency). The R unit returned by `deriveRUnit`
// is always in the POSITION's currency so the previews — which build their risk
// amount from position-currency prices — divide consistently.

/**
 * Money value of 1R, expressed in the POSITION's currency.
 *
 * Two paths:
 *  1. Accurate back-calc: when the server already computed `positionSizeInR`
 *     (needs a real stored stop), invert it against (initialEntry − stop) ×
 *     qty — the SAME basis the server used (`computePositionSizeInR` in
 *     `r-calculator.ts` is keyed on `initialEntry`, not the running average).
 *     That basis match makes the (initialEntry − stop) × qty term cancel
 *     exactly against the server's own numerator, so this is EXACT — not an
 *     approximation — regardless of how much the position has scaled in/out
 *     since (avgEntry drifting away from initialEntry no longer matters,
 *     because avgEntry is never part of this formula).
 *  2. NAV fallback: for a position with no stored stop yet, derive the R value
 *     from NAV × rPercentage% (BASE currency) and convert it into the position
 *     currency via `impliedFxRate` (base-per-unit-of-position-currency).
 *
 * Currency-gap rule (conventions 10 + 14): in the NAV fallback a NON-base
 * position needs FX. When the position is non-base AND the rate is genuinely
 * unavailable (`impliedFxRate` is null), this returns **null** so the preview
 * shows a gap ("--") — it must NOT fall back to the un-converted base value,
 * which would be wrong by the FX factor. `impliedFxRate` is also null in the
 * legitimate same-currency case; that case is handled separately (factor of 1)
 * and is distinguished here by comparing the currencies directly.
 *
 * A money-per-1R is intrinsically positive, hence the `unit.gt(0)` guard on
 * the accurate path — with the basis now matching the server's exactly, this
 * is a defensive guard against degenerate/malformed inputs rather than a
 * sign-mismatch catch (it should never actually trip in practice).
 */
export function deriveRUnit(params: {
  positionSizeInR: Decimal | null;
  initialStopLoss: Decimal | null;
  initialEntry: Decimal | null;
  quantity: Decimal;
  nav: Decimal | null;
  rPercentage: Decimal;
  positionCurrency: string;
  baseCurrency: string;
  impliedFxRate: Decimal | null;
}): Decimal | null {
  const {
    positionSizeInR,
    initialStopLoss,
    initialEntry,
    quantity,
    nav,
    rPercentage,
    positionCurrency,
    baseCurrency,
    impliedFxRate,
  } = params;

  if (positionSizeInR && initialStopLoss && initialEntry) {
    // `Decimal` is a truthy object, so guard a 0 size explicitly: dividing by it
    // yields a non-finite Decimal (decimal.js does not throw), which would leak
    // Infinity into the preview instead of a clean gap (convention 14). A 0 size
    // (stop exactly at entry) has no meaningful R unit → null.
    if (quantity.isZero() || positionSizeInR.isZero()) return null;
    const riskAmount = initialEntry.minus(initialStopLoss).times(quantity);
    const unit = riskAmount.div(positionSizeInR);
    return unit.gt(0) ? unit : null;
  }

  if (nav && nav.gt(0) && rPercentage.gt(0)) {
    const rValueBase = nav.times(rPercentage).div(100);
    // Same currency → no conversion needed (factor of 1).
    if (positionCurrency === baseCurrency) return rValueBase;
    // Non-base position: FX is required. A missing rate is a genuine gap, not a
    // factor of 1 — surface null rather than a wrong-by-fx figure.
    return impliedFxRate ? rValueBase.div(impliedFxRate) : null;
  }

  return null;
}

/**
 * Intended position size in R for the (possibly edited) initial stop.
 * Signed: a negative value means the stop sits on the wrong side of entry.
 *
 * Uses `initialEntry`, matching the server's `computePositionSizeInR` basis
 * (see `r-calculator.ts`) — NOT `avgEntry` — so this is the same "size at
 * entry" measure the server will persist on save, unaffected by any scaling
 * in/out that has since moved the running average away from initialEntry.
 */
export function computeLivePositionSizeInR(params: {
  derivedRUnit: Decimal | null;
  initialStopLoss: Decimal | null;
  initialEntry: Decimal | null;
  quantity: Decimal;
}): Decimal | null {
  const { derivedRUnit, initialStopLoss, initialEntry, quantity } = params;
  if (!derivedRUnit || !initialStopLoss || !initialEntry) return null;
  if (quantity.isZero()) return null;
  const riskAmount = initialEntry.minus(initialStopLoss).times(quantity);
  return riskAmount.div(derivedRUnit);
}

/**
 * Current open risk in R for the (possibly edited) current stop, at the live
 * price. Only meaningful for an open position with a known current price.
 * Signed: negative once price has moved past the stop.
 */
export function computeLiveCurrentRiskInR(params: {
  derivedRUnit: Decimal | null;
  currentStopLoss: Decimal | null;
  currentPrice: Decimal | null;
  quantity: Decimal;
  isOpen: boolean;
}): Decimal | null {
  const { derivedRUnit, currentStopLoss, currentPrice, quantity, isOpen } =
    params;
  if (!derivedRUnit || !currentStopLoss) return null;
  if (!isOpen || !currentPrice) return null;
  if (quantity.isZero()) return null;
  const riskAmount = currentPrice.minus(currentStopLoss).times(quantity);
  return riskAmount.div(derivedRUnit);
}
