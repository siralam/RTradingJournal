/**
 * Timezone-aware date/time formatting helpers.
 *
 * All functions accept a `timeZone` string (IANA) and use `Intl.DateTimeFormat`
 * so DST is always handled correctly.  Never use `date-fns/format` for user-
 * facing dates — that function is TZ-unaware and will display UTC wall-clock.
 *
 * Typical usage in components:
 *   const tz = useUserTimezone() ?? 'UTC';
 *   formatDate(row.date, tz)         // "May 27, 2026"
 *   formatDateTime(row.date, tz)     // "May 27, 2026, 09:30 AM"
 *   formatTime(row.date, tz)         // "09:30 AM"
 */

type DateInput = Date | string;

function toDate(input: DateInput): Date {
  return input instanceof Date ? input : new Date(input);
}

/**
 * Returns the UTC offset of `timeZone` at a given instant, in minutes.
 * e.g. UTC+8 → 480, UTC-5 → -300, UTC → 0.
 */
function getOffsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(at);
  const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  // U+2212 (−) is the Unicode minus sign emitted by some ICU builds.
  const match = raw.match(/^GMT([+\-−])(\d+)(?::(\d+))?$/);
  if (!match) return 0; // plain "GMT" = UTC
  const sign = match[1] === '+' ? 1 : -1;
  const h = parseInt(match[2], 10);
  const m = parseInt(match[3] ?? '0', 10);
  return sign * (h * 60 + m);
}

/**
 * "May 27, 2026" — month name, day, full year.
 */
export function formatDate(input: DateInput, timeZone: string): string {
  return new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone,
  }).format(toDate(input));
}

/**
 * "May 27, 2026, 09:30 AM"
 */
export function formatDateTime(input: DateInput, timeZone: string): string {
  return new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(toDate(input));
}

/**
 * "09:30 AM"
 */
export function formatTime(input: DateInput, timeZone: string): string {
  return new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(toDate(input));
}

/**
 * Returns a `Date` that represents today at 09:00 in the given IANA timezone.
 * Used as the default value for new-entry form date pickers.
 *
 * Algorithm:
 * 1. Resolve today's calendar date (YYYY, MM, DD) in the target TZ.
 * 2. Compute the TZ offset at noon on that calendar day (noon is safely within
 *    any DST window, so the offset is stable and accurate for 09:00).
 * 3. 09:00 local = (09:00 − offset) UTC → construct via `Date.UTC`.
 *    Negative UTC minutes roll over correctly (e.g. UTC+14 → previous UTC day).
 */
export function defaultEntryTime(timeZone: string): Date {
  const now = new Date();

  // Step 1 — today's calendar date in the target TZ.
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  })
    .formatToParts(now)
    .reduce<Record<string, string>>((acc, p) => {
      acc[p.type] = p.value;
      return acc;
    }, {});

  const year = parseInt(dateParts.year, 10);
  const month = parseInt(dateParts.month, 10);
  const day = parseInt(dateParts.day, 10);

  // Step 2 — offset at noon UTC on that calendar day (stable across DST).
  const noonUTC = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const offsetMin = getOffsetMinutes(timeZone, noonUTC);

  // Step 3 — 09:00 local = 09:00 − offset in UTC.
  // Date.UTC handles negative minutes / hours by rolling to the correct day.
  const utcMin = 9 * 60 - offsetMin;
  return new Date(
    Date.UTC(year, month - 1, day, Math.floor(utcMin / 60), utcMin % 60, 0),
  );
}
