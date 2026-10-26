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

import { instantFromZoneParts } from '@rtj/shared';

type DateInput = Date | string;

function toDate(input: DateInput): Date {
  return input instanceof Date ? input : new Date(input);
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

  return instantFromZoneParts(
    { year, month, day, hour: h, minute: min, second: 0, ms: 0 },
    timeZone,
  );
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
 * 2. Turn HH:MM on that day into a UTC instant (`instantFromZoneParts`, the
 *    rule the backend uses too, so a DST change day is right as well).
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

  // Step 2 — that wall-clock time in the target TZ, as a UTC instant.
  return instantFromZoneParts(
    { year, month, day, hour: h, minute: min, second: 0, ms: 0 },
    timeZone,
  );
}
