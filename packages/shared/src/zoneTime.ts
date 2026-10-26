// Wall-clock time in an IANA time zone <-> UTC instant. Both apps need the
// SAME answer: the web turns a form time or a day filter into an instant, and
// the backend repeats a recurring entry at the same wall-clock time
// (`recurrence.ts`). Only `Intl.DateTimeFormat` is used, no time-zone library.

/** A wall-clock reading: what a person in a zone sees on the clock. */
export type ZoneParts = {
  year: number;
  month: number; // 1-12 (calendar month, NOT 0-indexed)
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
};

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = FORMATTERS.get(tz);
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
    FORMATTERS.set(tz, f);
  }
  return f;
}

/**
 * The wall-clock parts a person in `tz` sees at the instant `utc`. Intl has
 * no milliseconds, so they are copied from the input.
 */
export function partsInZone(utc: Date, tz: string): ZoneParts {
  const map: Record<string, string> = {};
  for (const p of formatter(tz).formatToParts(utc)) map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    // h23 is 00..23, but some platforms print "24" at midnight.
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
    ms: utc.getUTCMilliseconds(),
  };
}

const partsAsUtcMs = (p: ZoneParts): number =>
  Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, p.ms);

/**
 * The zone's offset from UTC at an instant, in ms (east of UTC is positive).
 * Read by formatting the instant in the zone, so offsets with seconds (old
 * local mean time, e.g. Africa/Monrovia until 1972) are exact too.
 */
function offsetMsAt(utcMs: number, tz: string): number {
  const wholeSecond = Math.floor(utcMs / 1000) * 1000;
  return (
    partsAsUtcMs({ ...partsInZone(new Date(wholeSecond), tz), ms: 0 }) -
    wholeSecond
  );
}

const DAY_MS = 86_400_000;

/**
 * The UTC instant of a wall-clock time in `tz` (the opposite of
 * `partsInZone`).
 *
 * On a DST change day a wall-clock time can exist twice or not at all. We
 * follow the common rule (JavaScript's Temporal "compatible", java.time):
 * - it happens twice (clocks go back) → the FIRST one;
 * - it never happens (clocks go forward) → moved forward by the size of the
 *   jump, e.g. 02:30 on the New York spring day → 03:30. So the start of a
 *   day whose clocks jump at midnight (Chile, Cuba, the Azores) is the first
 *   minute that really exists on that day, never a minute of the day before.
 * This works the same east and west of UTC.
 *
 * How: the offsets one day before and one day after are the only two offsets
 * that can be in force (a zone changes at most once in two days). Each gives
 * a candidate instant; it is real if the clock shows the asked time there.
 */
export function instantFromZoneParts(parts: ZoneParts, tz: string): Date {
  const local = partsAsUtcMs(parts);
  const before = offsetMsAt(local - DAY_MS, tz);
  const after = offsetMsAt(local + DAY_MS, tz);
  // A candidate is real if the clock in `tz` shows the asked time at it.
  const real = [local - before, local - after].filter(
    (t) => partsAsUtcMs(partsInZone(new Date(t), tz)) === local,
  );
  // Twice (or a normal time, where both candidates are the same): the first.
  if (real.length > 0) return new Date(Math.min(...real));
  // Never: read it with the offset from before the jump, which lands after it.
  return new Date(local - before);
}
