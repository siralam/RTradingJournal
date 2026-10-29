import { todayUtcDay } from '@rtj/shared';
import type { DateRangeValue } from '../ds';
import { formatDate } from '../../utils/datetime';
import { resolveChartWindow } from '../dashboard/performance/chartWindow';

/**
 * The `from` / `to` days (`YYYY-MM-DD`) one export request sends. `null` =
 * leave it out: no lower bound, or "up to today" (the server's default).
 */
export interface ExportWindow {
  from: string | null;
  to: string | null;
}

/**
 * A range the page cannot send yet:
 * - `incomplete`: Custom without both days picked;
 * - `startsInFuture`: a performance range that starts after today (UTC). The
 *   server would answer 400, since it has no closes after today.
 */
export type ExportWindowProblem = 'incomplete' | 'startsInFuture';

export type ExportWindowResult =
  | { ok: true; window: ExportWindow }
  | { ok: false; problem: ExportWindowProblem };

const ok = (from: string | null, to: string | null): ExportWindowResult => ({
  ok: true,
  window: { from, to },
});

/**
 * The window of the transactions export, in the user's JOURNAL time zone
 * (`tz`), like the list pages (ADR-30). The server takes inclusive days and
 * turns them into instants itself.
 *
 * The presets set only `from`: a future-dated record is still included, the
 * same as on the list pages. YTD starts on 1 Jan; Last 12M starts on the same
 * day one year ago (the list pages' 1Y).
 */
export function transactionsExportWindow(
  range: DateRangeValue,
  now: Date,
  tz: string,
): ExportWindowResult {
  switch (range.preset) {
    case 'custom': {
      const { from, to } = range.custom;
      if (!from || !to) return { ok: false, problem: 'incomplete' };
      return ok(from, to);
    }
    case 'ytd':
      return ok(`${formatDate(now, tz).slice(0, 4)}-01-01`, null);
    case '1y': {
      const [y, m, d] = formatDate(now, tz).split('-').map(Number);
      // Date.UTC rolls 29 Feb of a non-leap year over to 1 Mar.
      const start = new Date(Date.UTC(y - 1, m - 1, d));
      return ok(start.toISOString().slice(0, 10), null);
    }
    default:
      return ok(null, null);
  }
}

/**
 * The window of the performance export, in UTC days (the NAV history is
 * UTC). `from` is the starting point: P&L and return are measured from its
 * close, exactly like the dashboard chart, so YTD and Last 12M come from the
 * chart's own `resolveChartWindow` (YTD = the close of the prior-year 31 Dec).
 * All time leaves `from` out: the server starts at the first record.
 *
 * `to` is left out when it is today or later ("up to today"), so a browser
 * clock that is ahead can never ask for a future day (400).
 */
export function performanceExportWindow(
  range: DateRangeValue,
  now: Date,
): ExportWindowResult {
  const today = todayUtcDay(now);
  switch (range.preset) {
    case 'custom': {
      const { from, to } = range.custom;
      if (!from || !to) return { ok: false, problem: 'incomplete' };
      if (from > today) return { ok: false, problem: 'startsInFuture' };
      return ok(from, to < today ? to : null);
    }
    case 'ytd':
      return ok(resolveChartWindow('YTD', { now }).from, null);
    case '1y':
      return ok(resolveChartWindow('1Y', { now }).from, null);
    default:
      return ok(null, null);
  }
}
