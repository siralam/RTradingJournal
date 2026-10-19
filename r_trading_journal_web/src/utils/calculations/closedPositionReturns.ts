import { Decimal, HUNDRED } from '../decimal';
import { toBaseCurrency } from './fxConversion';
import type { ClosedPosition } from '../../types';

/**
 * Closed-position return metrics, derived on the client from the backend's
 * lifetime aggregates so the closed-positions table and any future consumer
 * never drift. All return a **fraction** / raw multiple (or `null` when an
 * input is missing — never a fabricated 0, convention 14). The Return % caller
 * multiplies by 100 for display.
 *
 * Both metrics are sign-correct for long AND short without a direction flag:
 * `realisedPnl` already carries the sign, and the denominators are positive
 * magnitudes.
 */

/**
 * Return on invested capital: `realisedPnl ÷ cost basis`, where the cost basis
 * is `avgEntryPrice × |openedQuantity|` (the capital actually deployed). Both
 * numerator and denominator are in the position's own currency, so the result
 * is currency-invariant. Includes dividends/fees (they live in realisedPnl),
 * so it always agrees in sign with the Realized P&L column.
 *
 * Null when the lifetime aggregates are missing or the cost basis is ≤ 0.
 */
export function closedReturnPercentFraction(p: ClosedPosition): Decimal | null {
  const { avgEntryPrice, openedQuantity, realisedPnl } = p;
  if (avgEntryPrice === null || openedQuantity === null) return null;
  const costBasis = avgEntryPrice.times(openedQuantity.abs());
  if (costBasis.lte(0)) return null;
  return realisedPnl.div(costBasis);
}

/** rValue = NAV × R% ÷ 100 (base currency) — the dollar size of 1R. */
export function computeRValue(nav: Decimal, rPercentage: Decimal): Decimal {
  return nav.times(rPercentage).div(HUNDRED);
}

const MS_PER_DAY = 86_400_000;

/**
 * Holding period in whole days, from entry to the close (lastTransactionDate).
 * Rounded to the nearest day so intraday entry/exit times don't skew the count.
 * Null when there is no close date yet (shared by the Days cell and the
 * "sort by days" comparator so the two never drift).
 */
export function holdingDays(p: ClosedPosition): number | null {
  if (p.lastTransactionDate === null) return null;
  const entry = new Date(p.entryDate).getTime();
  const close = new Date(p.lastTransactionDate).getTime();
  return Math.max(0, Math.round((close - entry) / MS_PER_DAY));
}

/**
 * Return in R units: `realisedPnl(→base) ÷ rValue`. realisedPnl is converted to
 * the base currency (same FX path as the P&L column) and divided by the
 * portfolio's 1R size. Uses the CURRENT rValue (live NAV) — consistent with how
 * open positions report R; a trade closed long ago is measured against today's
 * 1R, not the 1R at the time of the trade.
 *
 * Null when FX to base is unavailable or rValue ≤ 0.
 */
export function closedReturnR(
  p: ClosedPosition,
  baseCurrency: string,
  fxRates: Record<string, number> | null,
  rValue: Decimal | null,
): Decimal | null {
  if (rValue === null || rValue.lte(0)) return null;
  const pnlInBase = toBaseCurrency(
    p.realisedPnl,
    p.currency,
    baseCurrency,
    fxRates,
  );
  if (pnlInBase === null) return null;
  return pnlInBase.div(rValue);
}
