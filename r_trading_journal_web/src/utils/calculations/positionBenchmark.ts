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
 * Both sides are **TOTAL returns** (price + dividends), so the Δ (alpha) is an
 * apples-to-apples comparison: the benchmark reinvests its dividends server-side
 * (ADR-47, folded into `benchmarkPriceAtEntry`) and the position adds its own
 * journaled income (`journaledIncome` = DIVIDEND + OTHERS).
 *
 * Currency note (DECISIONS.md ADR-22): both benchmark prices share the
 * benchmark's native currency, so the benchmark return is a pure ratio and the
 * resulting alpha is currency-agnostic even when the benchmark trades in a
 * different currency than the position; the position's income and cost basis are
 * both in the position's own currency, so its total return is a pure ratio too.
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
 * The position's own TOTAL return: the price return on the current open lot
 * `(currentPrice − avgEntry)/avgEntry` PLUS the journaled income yield
 * `journaledIncome / lifetimeCostBasis` — so it is comparable to the
 * dividend-inclusive benchmark return. The headline of the "Performance" column;
 * the Δ vs benchmark and the benchmark's own return sit beneath it. Null when
 * the live price is unavailable or there is no cost basis yet.
 *
 * Direction-aware: a SHORT (quantity < 0) gains when the price falls, so the
 * raw price ratio is negated. This keeps the displayed return sign-consistent
 * with the server-computed (signed) unrealised P&L — a winning short reads
 * positive. The income term is the signed income over the (always-positive)
 * cost basis, added directly (a short that owes a dividend has negative income,
 * which correctly reduces the return).
 *
 * Income denominator = `lifetimeCostBasis` (lifetime VWAP entry × total opened
 * qty), NOT the current-lot `avgEntry × |quantity|`: `journaledIncome` is
 * LIFETIME income (earned across every share ever held), so dividing by the
 * current lot would over-state the yield after a partial sell-down. Exact for a
 * never-scaled buy-and-hold (the two bases coincide). When `lifetimeCostBasis`
 * is null (pre-backfill aggregates) the income term is omitted rather than
 * fabricating a denominator (convention 14).
 */
export function positionReturnFraction(p: OpenPosition): Decimal | null {
  if (p.currentPrice === null || p.avgEntry.isZero()) return null;
  const raw = p.currentPrice.minus(p.avgEntry).div(p.avgEntry);
  const priceReturn = p.quantity.isNegative() ? raw.negated() : raw;
  if (p.lifetimeCostBasis === null || p.lifetimeCostBasis.isZero()) {
    return priceReturn;
  }
  return priceReturn.plus(p.journaledIncome.div(p.lifetimeCostBasis));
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
