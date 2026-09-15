import type { OpenPosition } from '../../types';
import {
  averageCostPrice,
  dilutedCostPrice,
  formatPriceCompact,
} from '../../utils/calculations';
import { keepVisible } from '../../utils/masking';

/**
 * Whether the diluted cost is worth showing next to the average cost: true
 * only when the two would PRINT differently. With nothing realised they are
 * equal; a tiny realised amount can also round to the same printed price. In
 * both cases a second, identical-looking line (and its hint) is just noise.
 * Compared on `formatPriceCompact` output on purpose — the formatter every
 * cost display (table, card, dialog) uses — so "differs" means "differs on
 * screen". Lives next to those components, not in `utils/calculations`,
 * because it is a display decision, not position math. False when either
 * cost is unknown.
 */
export function showsDilutedCost(
  p: Pick<OpenPosition, 'quantity' | 'avgEntry' | 'realisedPnl'>,
): boolean {
  const average = averageCostPrice(p);
  const diluted = dilutedCostPrice(p);
  if (average === null || diluted === null) return false;
  // keepVisible: the strings are only compared here, never rendered, so
  // there is nothing to hide (callers mask what they display).
  return (
    keepVisible(formatPriceCompact(average)) !==
    keepVisible(formatPriceCompact(diluted))
  );
}
