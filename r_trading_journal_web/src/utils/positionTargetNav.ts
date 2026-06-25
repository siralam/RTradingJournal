import { Decimal } from './decimal';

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
