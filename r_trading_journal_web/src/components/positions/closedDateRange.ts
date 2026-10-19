import type { DateRangeValue } from '../ds';
import { combineLocalDateWithTime, formatDate } from '../../utils/datetime';

/**
 * Parse a `yyyy-MM-dd` label into a browser-local `Date` carrying that calendar
 * day (`combineLocalDateWithTime` reads its y/m/d), then anchor it at the START
 * of that day in the JOURNAL timezone and return the UTC instant. `dayOffset`
 * shifts the calendar day first (e.g. `+1` for an exclusive upper bound).
 */
function journalDayStartIso(dayIso: string, tz: string, dayOffset = 0): string {
  const [y, m, d] = dayIso.split('-').map(Number);
  const local = new Date(y, m - 1, d + dayOffset);
  return combineLocalDateWithTime(local, '00:00', tz).toISOString();
}

/**
 * Resolves the date-range picker value into the `dateFrom` / `dateTo` query
 * params for `GET /positions/closed`.
 *
 * The bounds are UTC **instants** computed in the user's **journal timezone**
 * (NOT the browser tz, NOT a raw UTC calendar day), so the filter matches the
 * journal-tz dates the list actually displays. The range is **half-open**
 * `[dateFrom, dateTo)`: `dateTo` is the start of the day AFTER the picked end
 * day, in the journal tz, so the whole end day is included to sub-second
 * precision. Presets set only a lower bound (closed positions are always in the
 * past, so the rolling windows only loosen it). Returns `{}` for the unbounded
 * "all" window. See `DECISIONS.md` ADR-30.
 */
export function presetToDateRange(
  value: DateRangeValue,
  now: Date,
  tz: string,
): { dateFrom?: string; dateTo?: string } {
  const { preset, custom } = value;
  if (preset === 'all') return {};
  if (preset === 'custom') {
    return {
      dateFrom: custom.from ? journalDayStartIso(custom.from, tz) : undefined,
      dateTo: custom.to ? journalDayStartIso(custom.to, tz, 1) : undefined,
    };
  }
  // Today's calendar date in the journal tz, then walk the window back from it.
  const todayIso = formatDate(now, tz); // 'yyyy-MM-dd' in the journal tz
  if (preset === 'ytd') {
    return {
      dateFrom: journalDayStartIso(`${todayIso.slice(0, 4)}-01-01`, tz),
    };
  }
  const [y, m, d] = todayIso.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  if (preset === '7d') base.setDate(base.getDate() - 7);
  else if (preset === '30d') base.setDate(base.getDate() - 30);
  else if (preset === '1y') base.setFullYear(base.getFullYear() - 1);
  return {
    dateFrom: combineLocalDateWithTime(base, '00:00', tz).toISOString(),
  };
}
