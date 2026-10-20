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
 * Both sides are **TOTAL returns** (price + dividends): the benchmark reinvests
 * its dividends server-side (ADR-47, folded into `benchmarkPriceAtEntry`), and
 * the position's own return is built from `totalPnl`, which already holds its
 * journaled income (DIVIDEND + OTHERS) inside `realisedPnl`.
 *
 * Currency note (see benchmark-price.service.ts in the backend): both benchmark prices share the
 * benchmark's native currency, so the benchmark return is a pure ratio and the
 * resulting alpha is currency-agnostic even when the benchmark trades in a
 * different currency than the position; the position's P&L and cost basis are
 * both in the position's own currency, so its return is a pure ratio too.
 */

/**
 * Benchmark TOTAL return = (windowEnd − entry) / entry. `benchmarkPriceAtEntry`
 * is already the dividend-reinvestment-adjusted basis (ADR-47), so this ratio is
 * a total return, not price-only. Both prices share the benchmark's own currency.
 */
export function benchmarkReturnFraction(p: OpenPosition): Decimal | null {
  const entry = p.benchmarkPriceAtEntry;
  const end = p.benchmarkPriceAtWindowEnd;
  if (!p.benchmark || entry === null || end === null || entry.isZero()) {
    return null;
  }
  return end.minus(entry).div(entry);
}

/**
 * The position's own LIFETIME return: `totalPnl ÷ lifetimeCostBasis`.
 *
 * It is the same rule as the Closed tab, so a position's % does not jump when it
 * closes, and it can never be infinite. Rejected: a % over the diluted cost (it
 * divides by 0 or a negative number), and a per-position time- or money-weighted
 * return (needs a daily per-position series; deferred).
 *
 * - `totalPnl` = unrealised + realised (realised includes every closed leg,
 *   dividends and fees), so a part of the position sold at a loss earlier still
 *   counts. It always agrees in sign with the P&L column.
 * - Accepted residuals: a sell and buy-back inside one position adds the
 *   recycled money to the basis again, so the % is pulled toward 0. The basis
 *   excludes fees (VWAP) while `totalPnl` includes them. The detail dialog's
 *   unrealised % stays on the current-lot basis (unrealised P&L is measured
 *   against `avgEntry`). A row without lifetime aggregates shows `--`.
 * - `lifetimeCostBasis` = lifetime VWAP entry × |total opened quantity| — all the
 *   money ever put into the position. The same denominator the Closed tab uses
 *   (`closedReturnPercentFraction`), so the % does not jump when a position closes.
 *
 * No direction flag is needed: `totalPnl` is already signed (a winning short is
 * positive) and the basis is a positive magnitude.
 *
 * Accepted residual: a sell and buy-back inside the SAME position adds the
 * recycled money to the basis again, so the % is pulled toward 0 — a gain AND a
 * loss both look smaller than they really were.
 *
 * Null when the live price is missing (`totalPnl` null), or the lifetime
 * aggregates are missing / not positive — never a fabricated denominator.
 */
export function positionReturnFraction(p: OpenPosition): Decimal | null {
  const basis = p.lifetimeCostBasis;
  if (p.totalPnl === null || basis === null || basis.lte(0)) return null;
  return p.totalPnl.div(basis);
}

/**
 * Δ vs benchmark (the "alpha"): the position's own return minus the benchmark's
 * own return over the same window, as a fraction (0.042 = +4.2 percentage
 * points). `null` whenever EITHER input is missing — no benchmark set, no live
 * price, or no benchmark history reaching the entry date — so a missing
 * comparison never masquerades as a 0 (convention 14) and sorts to the end.
 *
 * Accepted residual: the benchmark is a point-to-point return from the
 * entry date, but money added to the position later was invested for a shorter
 * time. For a scaled-in position the two returns are not on exactly the same
 * time basis (a per-position money-weighted return would fix it — deferred).
 *
 * Note (shorts): a winning short has a positive `positionReturnFraction`, while
 * the benchmark return stays the raw long-index move. The Δ therefore compares
 * the short's signed return against a long benchmark — intentional, matching
 * the displayed (signed) headline.
 */
export function benchmarkDiffFraction(p: OpenPosition): Decimal | null {
  const pos = positionReturnFraction(p);
  const bench = benchmarkReturnFraction(p);
  if (pos === null || bench === null) return null;
  return pos.minus(bench);
}
