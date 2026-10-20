import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';

/**
 * Average cost per unit of the units held now — the backend's `avgEntry`
 * (current open lot; trading fees included, so buy fees raise a long's cost).
 * Shown next to the diluted cost as the primary "Cost" figure.
 *
 * Null when the position holds nothing (quantity 0 — the detail dialog's
 * closed-position shape carries `avgEntry: 0`), never a fabricated 0.
 */
export function averageCostPrice(
  p: Pick<OpenPosition, 'quantity' | 'avgEntry'>,
): Decimal | null {
  if (p.quantity.isZero()) return null;
  return p.avgEntry;
}

/**
 * Diluted cost per unit of an open position — the secondary "Cost"
 * figure on the open-positions table, card and detail dialog:
 *
 *   (quantity × avgEntry − realisedPnl) ÷ quantity
 *
 * It is the average cost AFTER counting the profit or loss already taken
 * (closed legs, dividends, fees — all inside `realisedPnl`). A realised gain
 * lowers the cost; a realised loss raises it. Because of that, for an open
 * position `totalPnl = quantity × (currentPrice − dilutedCost)` exactly: it is
 * the break-even price, so the diluted cost, Last price and P&L always agree
 * in sign. (The average cost shown above it does NOT — a position can trade
 * above its average cost and still be down overall.)
 *
 * Works for shorts without a direction flag: `quantity` is signed, so a
 * realised gain RAISES a short's cost (the price it can buy back at and still
 * break even).
 *
 * Why Cost is shown this way: after a partial sell at a loss, the current-lot
 * average cost can sit below Last while Total P&L is negative. Every number is
 * correct, but together they tell the wrong story. The diluted cost agrees with
 * the P&L sign. Both costs are shown (the average cost is what most broker apps
 * lead with). Rejected: showing only the average cost and fixing only the %.
 * With amounts masked, one versus two `****` lines still reveals whether a
 * position has realised P&L (accepted).
 *
 * The result can be 0 or negative (the position has already paid back more than
 * the money still in it). That is a real value and is shown as-is.
 *
 * Null when the position holds nothing (quantity 0 — e.g. the detail dialog's
 * closed-position shape): a per-unit cost does not exist, never a fabricated 0.
 */
export function dilutedCostPrice(
  p: Pick<OpenPosition, 'quantity' | 'avgEntry' | 'realisedPnl'>,
): Decimal | null {
  if (p.quantity.isZero()) return null;
  return p.avgEntry.minus(p.realisedPnl.div(p.quantity));
}
