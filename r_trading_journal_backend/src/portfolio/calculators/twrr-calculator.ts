import { Decimal, HUNDRED, ZERO } from '../../common/decimal';

/**
 * TWRR — Time-Weighted Rate of Return (non-annualised, geometrically linked).
 *
 * Measures pure investment performance, neutralising the size and timing of
 * external capital flows (DEPOSIT / WITHDRAWAL). Canonical definition (Wikipedia
 * "valued after flow" form / CFA): split the window into sub-periods at each
 * external flow, compute each sub-period growth factor, then geometrically link:
 *
 *   1 + TWR = Π (NAV_b − ΔC) / NAV_a
 *
 * where for consecutive known NAV points a → b, `ΔC` is the net external flow on
 * days (a, b] (DEPOSIT +, WITHDRAWAL −, in base at own-date FX). Subtracting ΔC
 * isolates the period's *investment* return because the closing `NAV_b` already
 * includes that period's deposited cash. The result is the **raw cumulative
 * period return** (non-annualised) — directly comparable to the de-annualised
 * money-weighted `ytdReturn` / `pnlSinceInceptionReturn`.
 *
 * Caller responsibilities (keep this function pure + window-agnostic):
 *  - `points` is the series of *known* daily NAVs (the live terminal NAV at
 *    "today" is the latest day); gap days are already omitted by the sweep, so a
 *    missing day simply links its neighbours across the hole (LENIENT gap
 *    policy). The function sorts `points` defensively by day before chaining, so
 *    a mis-ordered caller cannot corrupt the one-way cumulative-flow cursor.
 *  - The opening anchor (e.g. YTD's prior-year-end close) is just the first
 *    element; this function finds the first point with NAV > 0 as the baseline.
 *  - `flows` must already be valued in base at own-date FX. A flow whose FX is
 *    unavailable is a STRICT failure the caller handles upstream (it must not
 *    fabricate the flow value), passing nothing here / treating the window null.
 *
 * Zero-crossing (NAV passes through ≤ 0 then recovers): the chain CANNOT cross a
 * non-positive base (a return has no meaning relative to a zero/negative base).
 * Per the owner's explicit, informed choice, we **reset the anchor**: discard the
 * running product and restart the story at the next NAV > 0. This deliberately
 * hides the pre-recovery wipe (the alternative — strict geometric linking —
 * would peg TWR at −100% forever; neither is "honest"). Rejected: strict geometric
 * linking (pegs TWR at −100% forever after a wipe) and returning `null` through
 * a zero-crossing (the implementer's suggestion; the owner preferred reset).
 * Also rejected: a separate on-demand TWRR endpoint. The extra cost is only an
 * in-memory loop over the inception sweep that is already loaded, so the fields
 * are always on.
 *
 * Returns the percent as a Decimal (e.g. 7.42 for 7.42%), or `null` when there
 * is no measurable sub-period (no NAV > 0, single point, or a window collapsed
 * by a recovery that lands exactly on the terminal). A current total loss
 * (terminal NAV ≤ 0 reached by losses, not withdrawals) yields −100, floored.
 */
export interface TwrrNavPoint {
  /** UTC calendar day `YYYY-MM-DD`. */
  day: string;
  /** Base-currency NAV at end of `day`. The last point is the live terminal NAV. */
  nav: Decimal;
}

export interface TwrrFlow {
  /** UTC calendar day `YYYY-MM-DD` of the external flow. */
  day: string;
  /** Signed base-currency value at own-date FX: DEPOSIT positive, WITHDRAWAL negative. */
  base: Decimal;
}

export interface TwrrInput {
  points: TwrrNavPoint[];
  flows: TwrrFlow[];
}

const ONE = new Decimal(1);
const NEG_ONE = new Decimal(-1);

const byDay = (a: { day: string }, b: { day: string }): number =>
  a.day < b.day ? -1 : a.day > b.day ? 1 : 0;

export function calculateTwrr({ points, flows }: TwrrInput): Decimal | null {
  if (points.length === 0) return null;

  // Sort points defensively: the cumulative-flow cursor below only ever advances
  // (one-way), so a non-ascending `points` array would read the wrong flow
  // watermark and silently return a wrong number. Sorting here makes correctness
  // independent of the caller's ordering.
  const ordered = [...points].sort(byDay);

  // Cumulative external flow up to and including a given day, advanced in step
  // with the (ascending) points so ΔC over (a, b] = cum(b) − cum(a). A flow
  // dated exactly on the anchor day is baked into that anchor's NAV, so it is
  // correctly excluded from the *next* sub-period (cum(anchor) already counts it).
  const sortedFlows = [...flows].sort(byDay);
  let flowIdx = 0;
  let cumFlow = ZERO;
  const cumThrough = (day: string): Decimal => {
    while (flowIdx < sortedFlows.length && sortedFlows[flowIdx].day <= day) {
      cumFlow = cumFlow.plus(sortedFlows[flowIdx].base);
      flowIdx++;
    }
    return cumFlow;
  };

  let product = ONE;
  let started = false;
  // Tracks whether a valid sub-period factor has been computed SINCE the last
  // anchor reset — so a recovery that lands exactly on the terminal (no period
  // to measure after it) yields `null`, not a misleading 0%.
  let computedSinceAnchor = false;
  let prevNav = ZERO;
  let prevCum = ZERO;

  for (const p of ordered) {
    const cum = cumThrough(p.day);

    if (!started) {
      // Skip leading non-positive points (pre-investment: no capital, no return
      // to measure yet). The first NAV > 0 becomes the baseline anchor.
      if (p.nav.gt(0)) {
        started = true;
        prevNav = p.nav;
        prevCum = cum;
      }
      continue;
    }

    if (prevNav.lte(0)) {
      // The base of the next sub-period is non-positive. We only RESET the story
      // on an actual recovery (this point is NAV > 0). While still wiped, just
      // advance the cursor — keeping the loss leg in `product` so a portfolio
      // that stays at ≤ 0 through the terminal correctly reads −100%.
      if (p.nav.gt(0)) {
        product = ONE;
        computedSinceAnchor = false;
      }
      prevNav = p.nav;
      prevCum = cum;
      continue;
    }

    const deltaC = cum.minus(prevCum);
    product = product.times(p.nav.minus(deltaC).div(prevNav));
    computedSinceAnchor = true;
    prevNav = p.nav;
    prevCum = cum;
  }

  if (!computedSinceAnchor) return null;

  let result = product.minus(1);
  // Floor at −100%: a terminal NAV driven negative (debt) produces a factor < 0
  // and a product implying "lost more than everything"; clamp to a clean −100%.
  // A terminal 0 reached by WITHDRAWAL (not loss) yields factor ≈ 1 ⇒ ~0% and is
  // unaffected by this floor — the two cases are correctly distinguished.
  if (result.lt(NEG_ONE)) result = NEG_ONE;
  return result.times(HUNDRED);
}
