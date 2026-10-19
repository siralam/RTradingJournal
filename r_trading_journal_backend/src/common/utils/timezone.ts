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

// =============================================================================
// Zone-aware calendar arithmetic
// =============================================================================
//
// These utilities let us answer "advance instant X by N calendar months in
// zone Z" — i.e. preserve the wall-clock components (hour/minute/second) the
// user sees in Z, while honouring DST shifts in Z's calendar. Used by the
// recurring-cashflow / recurring-fx-conversion schedulers so a "monthly at
// 09:00" recurring entry continues to fire at 09:00 in the user's local
// time even across DST boundaries.
//
// We deliberately stay vanilla (Intl.DateTimeFormat only) rather than pulling
// in `date-fns-tz`. The whole TZ surface we need is ~3 small primitives.

export type ZoneParts = {
  year: number;
  month: number; // 1-12 (calendar month, NOT 0-indexed)
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
};

const ZONE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(tz: string): Intl.DateTimeFormat {
  let f = ZONE_FORMATTER_CACHE.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    ZONE_FORMATTER_CACHE.set(tz, f);
  }
  return f;
}

function readZoneParts(utc: Date, tz: string): Omit<ZoneParts, 'ms'> {
  const parts = zoneFormatter(tz).formatToParts(utc);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // h23: 00..23. Some platforms emit "24" at midnight under certain locale
    // combos — clamp defensively.
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/**
 * Extract the wall-clock components a user in timezone `tz` would see for
 * the UTC instant `utc`. Sub-second precision is preserved by reading the
 * input's `getMilliseconds()` directly (Intl.DateTimeFormat truncates ms).
 */
export function partsInZone(utc: Date, tz: string): ZoneParts {
  const base = readZoneParts(utc, tz);
  return { ...base, ms: utc.getUTCMilliseconds() };
}

// Zone offset, in milliseconds, at the given UTC instant. Positive for
// zones east of UTC. The implementation roundtrips through formatToParts:
// treat the wall-clock-in-zone components as if they were UTC, then
// subtract the actual UTC. Drops to whole-second resolution because
// formatToParts has no ms field — that's fine; offsets are always a
// whole number of minutes in IANA data, never sub-second.
function offsetMsAt(utcMs: number, tz: string): number {
  const p = readZoneParts(new Date(utcMs), tz);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  // utcMs may carry sub-second precision; floor to seconds so the offset
  // is exactly a multiple of 1000ms.
  const utcMsFloor = Math.floor(utcMs / 1000) * 1000;
  return asUtc - utcMsFloor;
}

/**
 * Inverse of `partsInZone`: given wall-clock parts a user in `tz` would
 * type ("2026-03-15 09:00 in Europe/London"), return the corresponding
 * UTC instant.
 *
 * DST handling: we iterate once. The first guess assumes the offset at
 * the parts-treated-as-UTC instant; the refinement applies the offset at
 * the candidate result. For non-existent wall-clocks (spring-forward
 * skipped hour, e.g. NY 2026-03-08 02:30), the result lands in the
 * post-transition offset — i.e. interpreting the time as if DST had
 * already taken effect. For ambiguous wall-clocks (fall-back
 * duplicated hour), we return the earlier (pre-transition) instant. Both
 * conventions match `date-fns-tz`'s default.
 */
export function instantFromZoneParts(parts: ZoneParts, tz: string): Date {
  const partsAsUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.ms,
  );
  const offset1 = offsetMsAt(partsAsUtcMs, tz);
  const candidate = partsAsUtcMs - offset1;
  const offset2 = offsetMsAt(candidate, tz);
  if (offset1 === offset2) return new Date(candidate);
  return new Date(partsAsUtcMs - offset2);
}

export type CalendarUnit = 'day' | 'week' | 'month' | 'year';

/**
 * Map Prisma's `RecurrenceFrequency` enum value to the calendar unit
 * `advanceInZone` understands. Centralised here so adding a new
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
 * Advance `instant` by `amount` calendar units in zone `tz`, preserving the
 * wall-clock hour/minute/second the user sees in `tz`. For MONTHLY/YEARLY,
 * clamps the day-of-month to the last day of the target month (e.g.
 * Jan 31 + 1 month → Feb 28 / 29).
 *
 * Equivalent to the standard JS Date.setMonth/setDate semantics but
 * grounded in `tz` instead of the server's local timezone — so the
 * result is correct regardless of what TZ the Node process happens to
 * run in.
 */
export function advanceInZone(
  instant: Date,
  amount: number,
  unit: CalendarUnit,
  tz: string,
): Date {
  const p = partsInZone(instant, tz);
  switch (unit) {
    case 'day': {
      // Build a JS Date in UTC, advance by N days, then read the parts.
      // This handles month/year rollover correctly without us redoing it.
      const tmp = new Date(
        Date.UTC(
          p.year,
          p.month - 1,
          p.day + amount,
          p.hour,
          p.minute,
          p.second,
          p.ms,
        ),
      );
      return instantFromZoneParts(
        {
          year: tmp.getUTCFullYear(),
          month: tmp.getUTCMonth() + 1,
          day: tmp.getUTCDate(),
          hour: p.hour,
          minute: p.minute,
          second: p.second,
          ms: p.ms,
        },
        tz,
      );
    }
    case 'week':
      return advanceInZone(instant, amount * 7, 'day', tz);
    case 'month': {
      const targetMonthZeroIdx = p.month - 1 + amount;
      const targetYear = p.year + Math.floor(targetMonthZeroIdx / 12);
      const targetMonth = ((targetMonthZeroIdx % 12) + 12) % 12; // 0..11
      const daysInTarget = daysInMonth(targetYear, targetMonth);
      const clampedDay = Math.min(p.day, daysInTarget);
      return instantFromZoneParts(
        {
          year: targetYear,
          month: targetMonth + 1,
          day: clampedDay,
          hour: p.hour,
          minute: p.minute,
          second: p.second,
          ms: p.ms,
        },
        tz,
      );
    }
    case 'year': {
      const targetYear = p.year + amount;
      const daysInTarget = daysInMonth(targetYear, p.month - 1);
      const clampedDay = Math.min(p.day, daysInTarget);
      return instantFromZoneParts(
        {
          year: targetYear,
          month: p.month,
          day: clampedDay,
          hour: p.hour,
          minute: p.minute,
          second: p.second,
          ms: p.ms,
        },
        tz,
      );
    }
  }
}

function daysInMonth(year: number, monthZeroIdx: number): number {
  // Day 0 of the next month = last day of this month.
  return new Date(Date.UTC(year, monthZeroIdx + 1, 0)).getUTCDate();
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
