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
 * The position's unrealised return on cost: (currentPrice − avgEntry) /
 * avgEntry. Ties to the unrealised P&L shown on the same row. Null when the
 * live price is unavailable or there is no cost basis yet.
 */
export function positionReturnFraction(p: OpenPosition): Decimal | null {
  if (p.currentPrice === null || p.avgEntry.isZero()) return null;
  return p.currentPrice.minus(p.avgEntry).div(p.avgEntry);
}

/**
 * Alpha = positionReturn − benchmarkReturn (both fractions). Null when either
 * leg is unavailable (no benchmark set, benchmark series too short, or live
 * price missing).
 */
export function positionAlphaFraction(p: OpenPosition): Decimal | null {
  const bench = benchmarkReturnFraction(p);
  const pos = positionReturnFraction(p);
  if (bench === null || pos === null) return null;
  return pos.minus(bench);
}
