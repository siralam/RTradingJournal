import { Decimal } from './decimal';
import { formatNumberClean } from './calculations/numberDisplay';
import { fromBaseCurrency } from './calculations/fxConversion';
import { keepVisible } from './masking';

/**
 * Bounds for a position's optional target allocation (a percent of NAV). Kept
 * in ONE place so the create dialog and the edit (detail) dialog validate
 * identically. The backend keeps its own copy — the canonical gate —
 * (`src/common/validators/is-target-nav-percent.validator.ts`); these two
 * separate-codebase copies must be kept in sync if either changes.
 */
export const TARGET_NAV_PERCENT_MIN = new Decimal('0.01');
export const TARGET_NAV_PERCENT_MAX = new Decimal('100');
export const TARGET_NAV_PERCENT_MAX_DP = 2;

/**
 * True when `v` is a valid target allocation: within [0.01, 100] and at most
 * 2 decimal places. `null` (unset) is valid — the field is optional, so
 * callers gate on presence separately. Mirrors the backend validator.
 */
export function isValidTargetNavPercent(v: Decimal | null): boolean {
  if (v === null) return true;
  if (v.lt(TARGET_NAV_PERCENT_MIN) || v.gt(TARGET_NAV_PERCENT_MAX))
    return false;
  return v.decimalPlaces() <= TARGET_NAV_PERCENT_MAX_DP;
}

/**
 * How many UNITS the current quantity differs from the target allocation, for
 * an open position. Returns `currentQty − targetQty`:
 *   > 0  → above target (overweight; sell to rebalance)
 *   < 0  → below target (underweight; buy to rebalance)
 *
 * Derived purely from the row's own fields — no NAV / FX / live-price lookup is
 * needed, because the price and FX terms cancel between the target value and
 * the current value (both share the same price + currency):
 *   targetQty / currentQty = targetNavPercent / percentOfNav
 *   ⇒ targetQty = currentQty × targetNavPercent ÷ percentOfNav
 *
 * Returns `null` (the caller omits the hint — never a fabricated 0) when the
 * delta is not meaningful or computable:
 *   - no target set,
 *   - non-long position (`quantity ≤ 0`) — target NAV % is a long-allocation concept,
 *   - `percentOfNav` null (server withheld it — a live-price gap makes the NAV
 *     denominator unknowable) or ≤ 0 (non-positive NAV) — can't derive target qty.
 */
export function targetQuantityDelta(
  quantity: Decimal,
  percentOfNav: Decimal | null,
  targetNavPercent: Decimal | null,
): Decimal | null {
  if (targetNavPercent === null) return null;
  if (!quantity.gt(0)) return null;
  if (percentOfNav === null || !percentOfNav.gt(0)) return null;
  const targetQty = quantity.times(targetNavPercent).div(percentOfNav);
  return quantity.minus(targetQty);
}

/**
 * Minimal translate signature satisfied by react-i18next's `t` and by test
 * stubs — keeps this util free of an i18next type dependency.
 */
export type TargetDeltaTranslate = (
  key: string,
  options?: { qty: string },
) => string;

/**
 * Build the human-readable rebalancing hint for a target-quantity `delta` — the
 * SINGLE source of truth shared by the desktop tooltip and the mobile card, so
 * the wording, the three i18n keys, and the "effectively flat" threshold never
 * drift between the two views.
 *
 * `delta` is `currentQty − targetQty` from {@link targetQuantityDelta}:
 *   > 0 → "{qty} above target", < 0 → "{qty} below target".
 *
 * "On target" is decided from the DISPLAY-rounded magnitude (what the user would
 * actually see): when the delta rounds to "0" at display precision the position
 * is effectively flat — a genuine "already balanced" result, not a fabricated 0.
 *
 * Returns `null` (caller omits the line) when `delta` is null (not computable),
 * or when `masked` is true — the delta is a QUANTITY, so while amounts are
 * masked the whole hint is suppressed (never rendered as "**** above target").
 * The privacy gate lives here, in the single source of truth, so no consumer
 * has to remember it.
 */
export function targetDeltaLabel(
  delta: Decimal | null,
  t: TargetDeltaTranslate,
  masked: boolean,
): string | null {
  if (delta === null) return null;
  if (masked) return null;
  // keepVisible: only reachable while amounts are unmasked (gate above) — and
  // the on-target check below needs the raw digits.
  const mag = keepVisible(formatNumberClean(delta.abs()));
  if (mag === '0') return t('positions.fromTargetOnTarget');
  return delta.gt(0)
    ? t('positions.fromTargetAbove', { qty: mag })
    : t('positions.fromTargetBelow', { qty: mag });
}

/**
 * How many units to BUY to open a position at `targetNavPercent` of the current
 * NAV — the sizing estimate shown live in the Add Position dialog.
 *
 *   targetValueBase = navBase × targetNavPercent ÷ 100
 *   targetValuePos  = targetValueBase converted base → position currency (FX)
 *   estimatedQty    = targetValuePos ÷ livePrice
 *
 * IMPORTANT: `livePrice` MUST be quoted in `positionCurrency` (the caller
 * guarantees this — stocks lock the currency to the matched exchange, crypto
 * forces USD). There is NO second FX between the price and the value; if a
 * future caller lets the two diverge this silently mis-sizes.
 *
 * Uses the CURRENT NAV (the new position is not yet added) — correct when the
 * buy is funded from existing portfolio cash, which leaves NAV unchanged
 * (cash → market value).
 *
 * Returns `null` (caller falls back to the static hint — never a fabricated
 * estimate, convention 14) when any input is missing or non-positive: no/invalid
 * target, NAV ≤ 0 (incl. first-run), live price ≤ 0 / unavailable, or FX missing.
 */
export function estimatedQuantityForTarget(args: {
  targetNavPercent: Decimal | null;
  navBase: Decimal | null;
  livePrice: Decimal | null;
  positionCurrency: string;
  baseCurrency: string;
  fxRates: Record<string, number> | null;
}): Decimal | null {
  const {
    targetNavPercent,
    navBase,
    livePrice,
    positionCurrency,
    baseCurrency,
    fxRates,
  } = args;
  if (targetNavPercent === null || !isValidTargetNavPercent(targetNavPercent))
    return null;
  if (!targetNavPercent.gt(0)) return null;
  if (navBase === null || !navBase.gt(0)) return null;
  if (livePrice === null || !livePrice.gt(0)) return null;
  const targetValueBase = navBase.times(targetNavPercent).div(100);
  const targetValuePos = fromBaseCurrency(
    targetValueBase,
    positionCurrency,
    baseCurrency,
    fxRates,
  );
  if (targetValuePos === null) return null;
  return targetValuePos.div(livePrice);
}
