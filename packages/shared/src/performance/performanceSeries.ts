import { Decimal } from '../decimal.js';
import type {
  BasketHistoryPoint,
  BenchmarkHistorySeries,
  NavHistoryPoint,
} from './types.js';

const ONE = new Decimal(1);
const NEG_ONE = new Decimal(-1);

/**
 * One chart row. `portfolioPct` / per-symbol benchmark pcts are cumulative
 * fractions from the window start (0.05 = +5%); `nav` / `windowPnl` feed the
 * tooltip. Everything stays Decimal — `.toNumber()` happens only at the
 * Recharts boundary.
 */
export interface PerformanceChartRow {
  /** UTC calendar day `YYYY-MM-DD`. */
  date: string;
  nav: Decimal;
  /** Flow-correct P&L since window start (`Δpnl`, NOT `ΔNAV`). */
  windowPnl: Decimal;
  /**
   * P&L change vs the PREVIOUS plotted point (`Δpnl` for the day; spans the
   * whole gap when days are missing). `null` on the window's first row —
   * there is no prior fact inside the window, never a fabricated 0.
   */
  dayPnl: Decimal | null;
  /**
   * The day's own TWRR sub-period return (`Δpnl/prevNav`). `null` when
   * `dayPnl` is `null` or the previous NAV ≤ 0 (no measurable base).
   * Deliberately NOT floored at −100% (unlike `portfolioPct`): the floor
   * protects the cumulative LINE from plotting below its axis; a single
   * day losing more than its opening NAV is a real fact the tooltip may
   * state plainly.
   */
  dayPct: Decimal | null;
  /** Daily-linked TWRR from window start. */
  portfolioPct: Decimal;
  /**
   * Benchmark % from window start, keyed by symbol. `null` before the
   * symbol's first available close (honest gap, the line starts later) —
   * never a fabricated flat 0%.
   */
  benchmarkPct: Record<string, Decimal | null>;
  /**
   * The selected tag basket on this day. `null` when no tag is selected, or
   * the basket series has no point for this day (a basket gap day, or today —
   * see `PerformanceChartCard`).
   */
  basket: BasketCell | null;
}

/** One day of the tag-basket line. */
export interface BasketCell {
  /** Basket gross exposure (no cash). */
  nav: Decimal;
  /** Basket P&L since the window start. */
  windowPnl: Decimal;
  /** Daily-linked return from the window start (see `buildBasketLine`). */
  pct: Decimal;
}

/**
 * Build the chart rows from the server series: the portfolio (the date axis),
 * the benchmarks, and the optional tag basket (see `buildBasketLine`).
 *
 * Portfolio line — exact daily-subperiod TWRR: the
 * nav-history `pnl` is NAV-identity, so each day's sub-period growth factor
 * collapses to `1 + Δpnl/prevNav`; chaining those IS the server TWRR
 * (`twrr-calculator.ts`) with daily valuation points.
 * Rejected: a raw NAV re-base (a mid-window deposit would read as performance);
 * a per-day XIRR series (one root-solve per point, unstable early values, and
 * money-weighted is not comparable to the flow-free benchmark lines); a
 * server-computed TWRR index (this chaining is exact from existing fields;
 * revisit only if a second consumer needs it). Mirrors its semantics: gap days (absent rows) link
 * across (lenient), a non-positive previous NAV has no measurable sub-period
 * → the anchor resets and the story restarts at the next valued day.
 *
 * Leading pre-inception rows (NAV exactly 0 with no P&L) are trimmed — the
 * window starts where the portfolio does, matching the spec's "snap to the
 * first available day".
 *
 * Benchmark lines — re-base `close/baseClose − 1`, aligned onto the
 * portfolio's date axis by nearest-prior carry-forward (a stock's weekend
 * value is Friday's close). The server now sends a **total-return** close
 * (split-adjusted + dividends reinvested, ADR-47), so this re-base yields a
 * total return that is comparable to the portfolio / tag-basket lines (which
 * include journaled dividends) — the client math is unchanged, only
 * the meaning of `close`. The baseline is the nearest-prior close ≤ the
 * window-start day (the fetch includes a pre-window buffer for this); a series
 * with no close until mid-window re-bases at its own first close and is `null`
 * before it.
 */
export function buildPerformanceSeries(
  navPoints: readonly NavHistoryPoint[],
  benchmarks: readonly BenchmarkHistorySeries[],
  basketPoints: readonly BasketHistoryPoint[] = [],
): PerformanceChartRow[] {
  const start = firstValuedIndex(navPoints);
  if (start < 0) return [];
  const points = navPoints.slice(start);

  const rows: PerformanceChartRow[] = [];
  // windowPnl baseline (a window's baseline is the close of the day
  // BEFORE it). When leading rows were trimmed, the last trimmed row IS that
  // prior close — using the first KEPT row instead would absorb its own
  // day's P&L into the baseline (a portfolio incepted mid-window with
  // same-day realised P&L would disagree with `ytdPnl` by exactly that).
  // An untrimmed window has no prior row in the response; its first row is
  // the requested anchor day itself (`from` = the anchor, window = (from, to]).
  const pnlStart = start > 0 ? navPoints[start - 1].pnl : points[0].pnl;
  let cum = ONE;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    let dayPnl: Decimal | null = null;
    let dayPct: Decimal | null = null;
    if (i > 0) {
      const prev = points[i - 1];
      dayPnl = p.pnl.minus(prev.pnl);
      if (prev.nav.gt(0)) {
        // The sub-period return is the chart's chaining factor minus 1 —
        // computing it once keeps the tooltip's day % and the line's
        // cumulative % the same number by construction.
        dayPct = dayPnl.div(prev.nav);
        cum = cum.mul(ONE.plus(dayPct));
      } else {
        // No measurable sub-period across a ≤0 base — reset the anchor and
        // restart the story here (the owner-chosen zero-crossing rule).
        cum = ONE;
      }
    } else if (start > 0) {
      // Inception/recovery day after trimmed rows: its P&L vs the prior
      // (trimmed) close is a real fact; the % stays null — the prior NAV
      // was ≤ 0, so there is no measurable base (same rule as the chain).
      dayPnl = p.pnl.minus(navPoints[start - 1].pnl);
    }
    rows.push({
      date: p.date,
      nav: p.nav,
      windowPnl: p.pnl.minus(pnlStart),
      dayPnl,
      dayPct,
      // Floor at −100%: a same-day loss exceeding the opening NAV (debt /
      // leverage) makes the raw factor negative; the server TWRR floors the
      // window result at −100 and the chart must not plot below it.
      portfolioPct: Decimal.max(cum.minus(ONE), NEG_ONE),
      benchmarkPct: {},
      basket: null,
    });
  }

  for (const series of benchmarks) {
    overlayBenchmark(rows, series);
  }
  // The basket is chained on its OWN full series first, then placed onto the
  // portfolio's date axis — chaining on the (possibly trimmed) portfolio axis
  // would skip basket days the portfolio does not plot.
  if (basketPoints.length > 0) {
    const cells = buildBasketLine(basketPoints);
    for (const row of rows) {
      row.basket = cells.get(row.date) ?? null;
    }
  }
  return rows;
}

/**
 * Where the portfolio line starts: the index of the first point with NAV > 0,
 * or −1 when there is none. Leading rows before it are trimmed — the same
 * "story starts at the first positive-NAV point" anchor rule as the server
 * TWRR (twrr-calculator.ts). Covers pre-inception real-0 rows (ADR-38) and a
 * zero/negative opening NAV alike.
 */
function firstValuedIndex(navPoints: readonly NavHistoryPoint[]): number {
  return navPoints.findIndex((p) => p.nav.gt(0));
}

/**
 * The day whose close is the 0% starting point of
 * `buildPerformanceSeries(navPoints)`: the last trimmed day when leading rows
 * were dropped, else the first row's own day. `null` when there is no row.
 * Lets a caller (the export) state the starting point without restating the
 * trim rule.
 */
export function performanceAnchorDate(
  navPoints: readonly NavHistoryPoint[],
): string | null {
  const start = firstValuedIndex(navPoints);
  if (start < 0) return null;
  return navPoints[start > 0 ? start - 1 : start].date;
}

/**
 * The tag-basket line, keyed by day.
 *
 * A basket holds no cash, so money bought on day D is not in D−1's `nav`. The
 * day's return base therefore adds the exposure opened since the previous
 * point:
 *
 *   base(D) = nav(prev) + (openedExposureToDate(D) − openedExposureToDate(prev))
 *   return(D) = Δpnl ÷ base(D)
 *
 * New money counts from the start of the day, and a sell from the end. The
 * running total also covers trades on gap days the server omitted.
 *
 * Differences from the portfolio line, on purpose:
 * - No leading trim: the line starts at 0% on the window's first day even if the
 *   tag holds nothing yet.
 * - No zero-crossing reset (unlike the portfolio line): a basket that sells out is an exit, not a
 *   wipe-out. A day with no base (held nothing, opened nothing) keeps the line
 *   FLAT. That day's Δpnl is normally 0; when it is not (a dividend journaled
 *   after a full exit) the money still shows in `windowPnl`, but not in the %.
 *
 * Rejected bases: net contribution (`prevNav + max(0, net buys)` and similar).
 * A same-day round trip from empty nets to a 0 base, and subtracting sell
 * proceeds collapses an exit day's base (it read −99% on real data). A per-day
 * opened amount on the wire was also rejected, because the client would lose
 * trades made on gap days the server omitted.
 * Accepted residual: on a rotation day (sell A, buy B) B's buy is counted on top
 * of A's prior exposure, so that day's % is diluted (about half for a like-for-
 * like swap). A rotation-aware base moved a real window by only 0.6 pp and
 * needs a second wire series, so it was not built.
 * The line is ADDED beside the portfolio line (the portfolio line stays), so the
 * user can see whether the tag beats the portfolio.
 */
export function buildBasketLine(
  points: readonly BasketHistoryPoint[],
): Map<string, BasketCell> {
  const cells = new Map<string, BasketCell>();
  if (points.length === 0) return cells;
  const pnlStart = points[0].pnl;
  let cum = ONE;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (i > 0) {
      const prev = points[i - 1];
      const base = prev.nav.plus(
        p.openedExposureToDate.minus(prev.openedExposureToDate),
      );
      // `> 0`, not `!== 0`: with today's server invariants (gross exposure ≥ 0,
      // opened total never falling) the base can only be exactly 0 — the
      // negative case is defensive, not a real path.
      if (base.gt(0)) {
        cum = cum.mul(ONE.plus(p.pnl.minus(prev.pnl).div(base)));
      }
    }
    cells.set(p.date, {
      nav: p.nav,
      windowPnl: p.pnl.minus(pnlStart),
      // Same −100% floor as the portfolio line (a short can lose more than
      // its base in one day).
      pct: Decimal.max(cum.minus(ONE), NEG_ONE),
    });
  }
  return cells;
}

/**
 * Fill `rows[*].benchmarkPct[series.symbol]` by walking the (ascending)
 * close series alongside the (ascending) row dates — nearest-prior
 * carry-forward, re-based on the first close at or before the first row.
 *
 * Carry-forward applies only WITHIN the series' known span: a weekend row
 * shows Friday's close because a later close proves the gap was a market
 * holiday, but rows AFTER the series' last available close are `null` (a
 * still-uncovered tail is an honest gap, never a fabricated duplicate).
 *
 * The server appends a LIVE today-point to a current series when the window
 * ends today, so in the normal case the series' last close IS today
 * and the line reaches the same right edge as the live-NAV portfolio line —
 * flat across a weekend/holiday, moving intraday while the market is open.
 * When the server supplies no today-point (a stale or still-backfilling
 * series, or a past `to`), the line honestly ends at its last close and the
 * legend reads that endpoint %.
 */
function overlayBenchmark(
  rows: PerformanceChartRow[],
  series: BenchmarkHistorySeries,
): void {
  const { symbol, points } = series;
  const lastKnownDate =
    points.length > 0 ? points[points.length - 1].date : null;
  let j = 0;
  let lastClose: Decimal | null = null;
  let base: Decimal | null = null;

  for (const row of rows) {
    while (j < points.length && points[j].date <= row.date) {
      lastClose = points[j].close;
      j += 1;
    }
    // Beyond the last known close there is no fact to carry — the line ends.
    if (lastKnownDate === null || row.date > lastKnownDate) {
      row.benchmarkPct[symbol] = null;
      continue;
    }
    // A zero close (baseline or mid-series) is a broken fact row, not a real
    // price — render the gap rather than a fabricated −100% drop.
    if (lastClose === null || lastClose.isZero()) {
      row.benchmarkPct[symbol] = null;
      continue;
    }
    // First available non-zero close ≤ a row day anchors the re-base.
    if (base === null) {
      base = lastClose;
    }
    row.benchmarkPct[symbol] = lastClose.div(base).minus(ONE);
  }
}

/**
 * Replace TODAY's point with the live terminal NAV — the same substitution
 * the server's TWRR metrics perform (`portfolio.service.ts
 * computeTwrReturns`: "the sweep's own last-day close is dropped in favour
 * of the LIVE terminal NAV"). The stored today row is computed from settled
 * facts only, i.e. a carry-forward of yesterday's closes until today's
 * land — without this the chart's terminal point duplicates yesterday and
 * contradicts the live NAV the KPI card shows.
 *
 * `pnl` is adjusted by pure algebra: pnl = NAV − cumContrib and the
 * contribution baseline is identical in both views of the same day, so
 * `pnl_live = pnl_stored + (liveNav − nav_stored)` — exact, no flow data
 * needed. Replace-only: when today is a GAP day (no stored row) the gap
 * stays (we cannot derive its pnl without the day's flow conversion), and
 * `liveNav === null` (live FX/metrics unavailable) leaves the settled view
 * untouched — a real prior value, never fabricated.
 */
export function withLiveTerminal(
  points: readonly NavHistoryPoint[],
  todayIso: string,
  liveNav: Decimal | null,
): readonly NavHistoryPoint[] {
  if (liveNav === null || !replacesTerminal(points, todayIso, liveNav)) {
    return points;
  }
  const last = points[points.length - 1];
  return [
    ...points.slice(0, -1),
    {
      date: last.date,
      nav: liveNav,
      pnl: last.pnl.plus(liveNav.minus(last.nav)),
    },
  ];
}

/**
 * Whether `withLiveTerminal` replaces the last point: there is a live NAV and
 * the last point is today. Lets a caller say whether today was valued live
 * without restating the rule.
 */
export function replacesTerminal(
  points: readonly NavHistoryPoint[],
  todayIso: string,
  liveNav: Decimal | null,
): boolean {
  return (
    liveNav !== null &&
    points.length > 0 &&
    points[points.length - 1].date === todayIso
  );
}

/** Last row's portfolio % — the legend's period-return chip. */
export function portfolioPeriodReturn(
  rows: readonly PerformanceChartRow[],
): Decimal | null {
  return rows.length > 0 ? rows[rows.length - 1].portfolioPct : null;
}

/**
 * The benchmark line's ENDPOINT % — the last non-null row. The trailing rows
 * are `null` once the portfolio's axis runs past the benchmark's last close
 * (its line ends earlier), so reading the last row would wrongly show `--`
 * for a line whose period return through its endpoint is known.
 */
export function benchmarkPeriodReturn(
  rows: readonly PerformanceChartRow[],
  symbol: string,
): Decimal | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i].benchmarkPct[symbol];
    if (v !== null && v !== undefined) return v;
  }
  return null;
}

/** The basket line's endpoint % — the last row that has a basket value. */
export function basketPeriodReturn(
  rows: readonly PerformanceChartRow[],
): Decimal | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const cell = rows[i].basket;
    if (cell !== null) return cell.pct;
  }
  return null;
}
