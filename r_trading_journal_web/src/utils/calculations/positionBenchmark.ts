import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';

/**
 * Position-vs-benchmark return helpers, shared by the open-positions
 * "Performance" column (which shows three figures — the position's own return,
 * the Δ vs benchmark, and the benchmark's own return) and the list sorter (the
 * `positionReturn` + `benchmarkDiff` sort keys) so display and sort never drift.
 * All functions return a **fraction** (0.025 = 2.5%), or `null` when an input is
 * missing — never a fabricated 0 (convention 14). Callers multiply by 100 for
 * display.
 *
 * Currency note (DECISIONS.md ADR-22): both benchmark prices share the
 * benchmark's native currency, so the benchmark return is a pure ratio and the
 * resulting alpha is currency-agnostic even when the benchmark trades in a
 * different currency than the position.
 */

/** (windowEnd − entry) / entry, in the benchmark's own currency. */
export function benchmarkReturnFraction(p: OpenPosition): Decimal | null {
  const entry = p.benchmarkPriceAtEntry;
  const end = p.benchmarkPriceAtWindowEnd;
  if (!p.benchmark || entry === null || end === null || entry.isZero()) {
    return null;
  }
  return end.minus(entry).div(entry);
}

/**
 * The position's own return on cost: (currentPrice − avgEntry) / avgEntry.
 * The headline of the "Performance" column; the Δ vs benchmark and the
 * benchmark's own return sit beneath it. Null when the live price is
 * unavailable or there is no cost basis yet.
 *
 * Direction-aware: a SHORT (quantity < 0) gains when the price falls, so the
 * raw ratio is negated. This keeps the displayed return sign-consistent with
 * the server-computed (signed) unrealised P&L — a winning short reads positive.
 */
export function positionReturnFraction(p: OpenPosition): Decimal | null {
  if (p.currentPrice === null || p.avgEntry.isZero()) return null;
  const raw = p.currentPrice.minus(p.avgEntry).div(p.avgEntry);
  return p.quantity.isNegative() ? raw.negated() : raw;
}

/**
 * Δ vs benchmark (the "alpha"): the position's own return minus the benchmark's
 * own return over the same window, as a fraction (0.042 = +4.2 percentage
 * points). `null` whenever EITHER input is missing — no benchmark set, no live
 * price, or no benchmark history reaching the entry date — so a missing
 * comparison never masquerades as a 0 (convention 14) and sorts to the end.
 *
 * Note (shorts): `positionReturnFraction` negates a short's raw return so a
 * winning short reads positive, while the benchmark return stays the raw
 * long-index move. The Δ therefore compares a sign-flipped short return against
 * a long benchmark — intentional, matching the displayed (signed) headline.
 */
export function benchmarkDiffFraction(p: OpenPosition): Decimal | null {
  const pos = positionReturnFraction(p);
  const bench = benchmarkReturnFraction(p);
  if (pos === null || bench === null) return null;
  return pos.minus(bench);
}
