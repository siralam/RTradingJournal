// UTC calendar-day helpers for the performance maths. All NAV and benchmark
// history is keyed by UTC day (`YYYY-MM-DD`), never by a user's time zone
// (conventions #12).

/** Days of benchmark closes to fetch BEFORE a window starts, so the % line
 * can start from the nearest earlier close on the window's first day (covers
 * a weekend plus a holiday cluster; the longest regular US-market gap is 4
 * days). */
export const BENCHMARK_BASELINE_BUFFER_DAYS = 7;

const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

/** Today as a UTC day, `YYYY-MM-DD`. */
export const todayUtcDay = (now: Date = new Date()): string => isoDay(now);

/** Step a `YYYY-MM-DD` day forward or back by n UTC calendar days. */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDay(d);
}
