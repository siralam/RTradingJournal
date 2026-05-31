import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';

/**
 * Position-vs-benchmark return helpers, shared by the open-positions table
 * (display) and the list sorter (the "vs Benchmark" / alpha sort) so the two
 * never drift. All functions return a **fraction** (0.025 = 2.5%), or `null`
 * when an input is missing — never a fabricated 0 (convention 14). Callers
 * multiply by 100 for display.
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
 * Shown as the headline of the "vs Benchmark" column (the benchmark's own
 * return sits beside it for comparison — no diff). Null when the live price is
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
