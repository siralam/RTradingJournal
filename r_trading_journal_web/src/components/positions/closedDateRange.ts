import type { DateRangeValue } from '../ds';

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10); // yyyy-mm-dd (UTC)
}

/**
 * Resolves the date-range picker value into the `dateFrom` / `dateTo` query
 * params for `GET /positions/closed` (inclusive ISO date bounds, UTC —
 * convention 12). Presets are anchored to `now`; the rolling windows set only a
 * lower bound (closed positions are always in the past, so no upper bound is
 * needed). Returns `{}` for the unbounded "all" window.
 */
export function presetToDateRange(
  value: DateRangeValue,
  now: Date,
): { dateFrom?: string; dateTo?: string } {
  const { preset, custom } = value;
  if (preset === 'all') return {};
  if (preset === 'custom') {
    return {
      dateFrom: custom.from || undefined,
      dateTo: custom.to || undefined,
    };
  }
  if (preset === 'ytd') {
    return { dateFrom: `${now.getUTCFullYear()}-01-01` };
  }
  const d = new Date(now);
  if (preset === '7d') d.setUTCDate(d.getUTCDate() - 7);
  else if (preset === '30d') d.setUTCDate(d.getUTCDate() - 30);
  else if (preset === '1y') d.setUTCFullYear(d.getUTCFullYear() - 1);
  return { dateFrom: isoDate(d) };
}
