import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';

/**
 * Diluted cost per unit of an open position (ADR-77) — the "Cost" shown on the
 * open-positions table, card and detail dialog:
 *
 *   (quantity × avgEntry − realisedPnl) ÷ quantity
 *
 * It is the average cost AFTER counting the profit or loss already taken
 * (closed legs, dividends, fees — all inside `realisedPnl`). A realised gain
 * lowers the cost; a realised loss raises it. Because of that, for an open
 * position `totalPnl = quantity × (currentPrice − dilutedCost)` exactly, so the
 * Cost, Last price and P&L columns always agree in sign.
 *
 * Works for shorts without a direction flag: `quantity` is signed, so a
 * realised gain RAISES a short's cost (the price it can buy back at and still
 * break even).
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
