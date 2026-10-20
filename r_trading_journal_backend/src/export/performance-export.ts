import {
  buildPerformanceSeries,
  performanceAnchorDate,
  replacesTerminal,
  shiftDay,
  withLiveTerminal,
  type NavHistoryPoint,
} from '@rtj/shared';
import { serializeDecimal, type Decimal } from '../common/decimal';
import type { PerformanceExportRowDto, PerformanceTodayDto } from './dto';

/** Today's live valuation, as `GET /portfolio/nav` gives it to the chart. */
export interface LiveValuation {
  nav: Decimal;
  fxRatesStale: boolean;
  fxRatesAsOf: string | null;
}

export interface PerformanceExportRows {
  /** The day whose close is the 0% starting point; null when no day has a value. */
  anchorDate: string | null;
  rows: PerformanceExportRowDto[];
  /** How today's row was valued; null when today has no valued row. */
  today: PerformanceTodayDto | null;
}

/**
 * The performance export rows, from the SAME shared maths the dashboard chart
 * runs (`@rtj/shared`): today's stored row is replaced by the live NAV
 * (`withLiveTerminal`), then the daily-linked TWRR line is built from the
 * window start (`buildPerformanceSeries`, no benchmarks). `points` must be
 * shaped like the chart's input (the `GET /portfolio/nav/history` wire values
 * for `window`), so the two give the same digits.
 *
 * Added on top, without changing any number:
 * - `anchorDate`: the real starting point (`performanceAnchorDate`, the
 *   shared rule). The shared maths drops the leading days whose NAV is 0 or
 *   below (before the first deposit, or after everything was withdrawn); the
 *   starting point is then the close of the last dropped day, and those
 *   dropped days get no row, as on the chart.
 * - gap rows: every other day in `window` without a point (a price or FX rate
 *   missing) gets a row with empty values, so a reader sees the gap instead of
 *   a missing date — also at the start or the end of the window.
 */
export function buildPerformanceExportRows(
  points: readonly NavHistoryPoint[],
  window: { from: string; to: string },
  todayIso: string,
  live: LiveValuation | null,
): PerformanceExportRows {
  const liveNav = live?.nav ?? null;
  const valued = withLiveTerminal(points, todayIso, liveNav);
  const series = buildPerformanceSeries(valued, []);

  const byDate = new Map(series.map((r) => [r.date, r]));
  const pointDays = new Set(points.map((p) => p.date));
  const rows: PerformanceExportRowDto[] = [];
  for (let day = window.from; day <= window.to; day = shiftDay(day, 1)) {
    const row = byDate.get(day);
    // A day with a point but no row is one the shared maths dropped before
    // the line starts (NAV 0 or below, e.g. before the first deposit): it
    // has a value, so it is not a gap, and the chart does not show it either.
    if (row === undefined && pointDays.has(day)) continue;
    rows.push({
      date: day,
      nav: row ? serializeDecimal(row.nav) : null,
      pnl: row ? serializeDecimal(row.windowPnl) : null,
      twrrReturn: row ? serializeDecimal(row.portfolioPct) : null,
      dayComplete: day !== todayIso,
    });
  }

  let today: PerformanceTodayDto | null = null;
  if (byDate.has(todayIso)) {
    today =
      live !== null && replacesTerminal(points, todayIso, liveNav)
        ? {
            valuation: 'live',
            fxRatesStale: live.fxRatesStale,
            fxRatesAsOf: live.fxRatesAsOf,
          }
        : { valuation: 'lastClose', fxRatesStale: null, fxRatesAsOf: null };
  }
  return { anchorDate: performanceAnchorDate(valued), rows, today };
}
