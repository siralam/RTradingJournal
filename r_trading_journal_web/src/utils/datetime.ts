/**
 * Timezone-aware date/time formatting and construction helpers.
 *
 * All functions accept a `timeZone` string (IANA) and use `Intl.DateTimeFormat`
 * so DST is always handled correctly.  Never use `date-fns/format` for user-
 * facing dates — that function is TZ-unaware and will display UTC wall-clock.
 *
 * Output formats (consistent across all locales):
 *   formatDate(row.date, tz)         // "2026-05-27"
 *   formatDateTime(row.date, tz)     // "2026-05-27 14:30"
 *   formatTime(row.date, tz)         // "14:30"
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
 * "2026-05-27" — ISO date (YYYY-MM-DD) in the given timezone.
 */
export function formatDate(input: DateInput, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  }).format(toDate(input));
}

/**
 * "2026-05-27 14:30" — ISO date + 24-hour time in the given timezone.
 */
export function formatDateTime(input: DateInput, timeZone: string): string {
  return `${formatDate(input, timeZone)} ${formatTime(input, timeZone)}`;
}

/**
 * "14:30" — 24-hour HH:MM in the given timezone.
 */
export function formatTime(input: DateInput, timeZone: string): string {
  const d = toDate(input);
  const parts = new Intl.DateTimeFormat('en', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(d);
  const h = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${h}:${m}`;
}

// Regex for a valid 24-hour HH:MM string.
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Combines a browser-local `Date` from a calendar picker with an "HH:MM"
 * wall-clock time string treated as being in `timeZone`, returning the
 * correct UTC instant.
 *
 * The `localDate` is expected to come from a date-picker that operates in
 * browser local time — we extract its calendar date (year/month/day) in
 * browser-local coordinates, then construct the UTC instant for HH:MM in
 * the journal timezone.
 *
 * Falls back to 00:00 in `timeZone` when `timeHHMM` is malformed.
 */
export function combineLocalDateWithTime(
  localDate: Date,
  timeHHMM: string,
  timeZone: string,
): Date {
  // Extract calendar date from the browser-local Date (same as date picker).
  const year = localDate.getFullYear();
  const month = localDate.getMonth() + 1;
  const day = localDate.getDate();

  // Parse HH:MM; fall back to 00:00 if malformed.
  const match = HHMM_RE.exec(timeHHMM);
  const h = match ? Number(match[1]) : 0;
  const min = match ? Number(match[2]) : 0;

  // Offset at noon UTC on this calendar day — stable across DST.
  const noonUTC = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const offsetMin = getOffsetMinutes(timeZone, noonUTC);

  // HH:MM in journal TZ → UTC instant: minutes-after-midnight = h*60 + min −
  // offset. Pass the whole value as the MINUTES argument and let Date.UTC
  // normalise it. Do NOT split into Math.floor(total/60) hours + (total%60)
  // minutes: for a negative total (an early-morning wall-clock in a positive-
  // offset zone, e.g. 00:50 in UTC+8 → total = −430) JS's `%` returns a
  // negative remainder that disagrees with `floor` (−8*60 + −10 = −490 ≠ −430),
  // landing the result a full hour early.
  const totalMin = h * 60 + min - offsetMin;
  return new Date(Date.UTC(year, month - 1, day, 0, totalMin, 0));
}

/**
 * Given a UTC instant and a journal timezone, returns a `Date` whose
 * browser-local calendar date (year/month/day) matches the calendar date of
 * the instant in that timezone.
 *
 * Use this when loading a stored UTC datetime into a date-picker so the picker
 * displays the correct journal-TZ calendar date regardless of the browser's
 * system timezone.
 *
 * Example: 2026-05-27T01:00:00Z in Asia/Hong_Kong (+08:00) is 09:00 on May 27.
 * `localDateForDisplay` returns a Date whose local getDate() === 27.
 */
export function localDateForDisplay(utcDate: Date, timeZone: string): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  })
    .format(utcDate)
    .split('-');
  return new Date(parseInt(ymd[0]), parseInt(ymd[1]) - 1, parseInt(ymd[2]));
}

/**
 * Returns the default instant used to seed a NEW-entry form's date + time
 * fields. Callers render it in the journal timezone via `localDateForDisplay`
 * (date) and `formatTime` (time).
 *
 * Default (no `fixedTimeHHMM`): the **current instant** ("now"). The form opens
 * pre-filled with today's date and the current wall-clock time in the journal
 * timezone — handy when an entry is logged right as it happens.
 *
 * Override (`fixedTimeHHMM`, e.g. "09:00"): today's calendar date in `timeZone`
 * at that fixed wall-clock time instead of "now". Used by the recurring-schedule
 * forms, where a clean anchor time reads better than "now + random minutes".
 *
 * Override algorithm:
 * 1. Resolve today's calendar date (YYYY, MM, DD) in the target TZ.
 * 2. Compute the TZ offset at noon on that calendar day (noon is safely within
 *    any DST window, so the offset is stable and accurate for the chosen time).
 * 3. HH:MM local = (HH:MM − offset) UTC → construct via `Date.UTC`.
 *    Negative UTC minutes roll over correctly (e.g. UTC+14 → previous UTC day).
 *    A malformed `fixedTimeHHMM` falls back to 00:00 (mirrors
 *    `combineLocalDateWithTime`).
 */
export function defaultEntryTime(
  timeZone: string,
  fixedTimeHHMM?: string,
): Date {
  const now = new Date();

  // Default: the current instant. The caller projects it into the journal TZ.
  if (fixedTimeHHMM === undefined) return now;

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

  // Parse the fixed HH:MM; fall back to 00:00 if malformed.
  const match = HHMM_RE.exec(fixedTimeHHMM);
  const h = match ? Number(match[1]) : 0;
  const min = match ? Number(match[2]) : 0;

  // Step 2 — offset at noon UTC on that calendar day (stable across DST).
  const noonUTC = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const offsetMin = getOffsetMinutes(timeZone, noonUTC);

  // Step 3 — HH:MM local = (HH:MM − offset) in UTC. Pass minutes-after-midnight
  // as the MINUTES arg so Date.UTC normalises it correctly even when negative
  // (see combineLocalDateWithTime — a floor/`%` split is wrong for negatives).
  const utcMin = h * 60 + min - offsetMin;
  return new Date(Date.UTC(year, month - 1, day, 0, utcMin, 0));
}
