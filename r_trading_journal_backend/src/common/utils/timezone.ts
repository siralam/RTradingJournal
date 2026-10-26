/**
 * IANA timezone helpers.
 *
 * We rely on Node's `Intl.DateTimeFormat` constructor as the source of
 * truth: it throws `RangeError` on unknown IANA names and silently
 * canonicalises aliases (e.g. `utc` → `UTC`, `US/Eastern` →
 * `America/New_York`, `Japan` → `Asia/Tokyo`).
 *
 * `Intl.supportedValuesOf('timeZone')` was considered but omits `UTC` /
 * `Etc/UTC` on some Node builds, so it's the wrong primitive for "is this
 * a valid timezone".
 */

import { instantFromZoneParts, partsInZone } from '@rtj/shared';

// The longest real IANA name today is "America/Argentina/ComodRivadavia"
// at 32 chars. 100 is a comfortable ceiling that defangs adversarial
// inputs (`.trim()` would otherwise walk multi-MB strings before
// `Intl.DateTimeFormat` rejects them).
const MAX_IANA_NAME_LENGTH = 100;

/**
 * Returns the canonical IANA name if `value` is a valid timezone, or
 * `null` otherwise. Trims whitespace; rejects empty strings and strings
 * longer than `MAX_IANA_NAME_LENGTH` chars.
 *
 * Examples:
 *   normalizeIanaTimezone('utc')           // 'UTC'
 *   normalizeIanaTimezone(' Asia/Hong_Kong ') // 'Asia/Hong_Kong'
 *   normalizeIanaTimezone('US/Eastern')    // 'America/New_York'
 *   normalizeIanaTimezone('Foo/Bar')       // null
 *   normalizeIanaTimezone('')              // null
 */
export function normalizeIanaTimezone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_IANA_NAME_LENGTH) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return fmt.resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * Boolean predicate built on top of `normalizeIanaTimezone`.
 */
export function isValidIanaTimezone(value: unknown): boolean {
  return normalizeIanaTimezone(value) !== null;
}

// Wall-clock <-> instant lives in `@rtj/shared` (one rule for the backend and
// the web: a time typed in a form and a recurring entry's next time must be
// the same instant). Re-exported so callers keep importing from here.
export { instantFromZoneParts, partsInZone, type ZoneParts } from '@rtj/shared';

export type CalendarUnit = 'day' | 'week' | 'month' | 'year';

/**
 * Map Prisma's `RecurrenceFrequency` enum value to the calendar unit
 * the recurring schedule (`recurrence.ts`) uses. Centralised here so adding a new
 * frequency tier (e.g. quarterly) only requires touching one place.
 */
export function frequencyToCalendarUnit(
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY',
): CalendarUnit {
  switch (frequency) {
    case 'DAILY':
      return 'day';
    case 'WEEKLY':
      return 'week';
    case 'MONTHLY':
      return 'month';
    case 'YEARLY':
      return 'year';
  }
}

/**
 * Rewrite a UTC instant so its wall-clock components in `toTz` match its
 * wall-clock components in `fromTz`. Used by the "shift recurring
 * schedules on timezone change" feature: a deposit scheduled at 09:00 in
 * HK becomes a deposit scheduled at 09:00 in NY (i.e. its UTC instant
 * moves).
 */
export function rebaseInstantBetweenZones(
  instant: Date,
  fromTz: string,
  toTz: string,
): Date {
  const parts = partsInZone(instant, fromTz);
  return instantFromZoneParts(parts, toTz);
}
