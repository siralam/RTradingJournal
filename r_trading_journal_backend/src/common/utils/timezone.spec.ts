import {
  instantFromZoneParts,
  isValidIanaTimezone,
  normalizeIanaTimezone,
  partsInZone,
  rebaseInstantBetweenZones,
} from './timezone';

describe('normalizeIanaTimezone', () => {
  it('returns canonical name for valid IANA timezones', () => {
    expect(normalizeIanaTimezone('UTC')).toBe('UTC');
    expect(normalizeIanaTimezone('Asia/Hong_Kong')).toBe('Asia/Hong_Kong');
    expect(normalizeIanaTimezone('America/New_York')).toBe('America/New_York');
    expect(normalizeIanaTimezone('Europe/London')).toBe('Europe/London');
  });

  it('canonicalises case variants and aliases', () => {
    // DateTimeFormat is case-insensitive for input, returns canonical case
    expect(normalizeIanaTimezone('utc')).toBe('UTC');
    expect(normalizeIanaTimezone('asia/hong_kong')).toBe('Asia/Hong_Kong');
    // Etc/UTC and GMT collapse to UTC
    expect(normalizeIanaTimezone('Etc/UTC')).toBe('UTC');
    expect(normalizeIanaTimezone('GMT')).toBe('UTC');
    // Legacy aliases canonicalise to current zones
    expect(normalizeIanaTimezone('US/Eastern')).toBe('America/New_York');
    expect(normalizeIanaTimezone('Japan')).toBe('Asia/Tokyo');
  });

  it('trims whitespace before resolving', () => {
    expect(normalizeIanaTimezone('  UTC  ')).toBe('UTC');
    expect(normalizeIanaTimezone('\tAsia/Hong_Kong\n')).toBe('Asia/Hong_Kong');
  });

  it('returns null for invalid input', () => {
    expect(normalizeIanaTimezone('Foo/Bar')).toBeNull();
    // Space instead of underscore — not accepted
    expect(normalizeIanaTimezone('America/New York')).toBeNull();
    expect(normalizeIanaTimezone('')).toBeNull();
    expect(normalizeIanaTimezone('   ')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(normalizeIanaTimezone(null)).toBeNull();
    expect(normalizeIanaTimezone(undefined)).toBeNull();
    expect(normalizeIanaTimezone(123)).toBeNull();
    expect(normalizeIanaTimezone({})).toBeNull();
  });

  it('rejects strings longer than the max length (DoS guard) without invoking Intl', () => {
    // Length check happens before `.trim()` / `Intl.DateTimeFormat`, so this
    // returns null in O(1) instead of walking a multi-MB string. We pad with
    // padding chars that would also fail validation if they did reach Intl —
    // belt-and-braces.
    const huge = 'A'.repeat(10_000);
    expect(normalizeIanaTimezone(huge)).toBeNull();
  });
});

describe('partsInZone', () => {
  it('extracts wall-clock components in the named zone', () => {
    // 2026-01-15 09:00 HKT = UTC 2026-01-15 01:00.
    const utc = new Date(Date.UTC(2026, 0, 15, 1, 0, 0, 0));
    expect(partsInZone(utc, 'Asia/Hong_Kong')).toEqual({
      year: 2026,
      month: 1,
      day: 15,
      hour: 9,
      minute: 0,
      second: 0,
      ms: 0,
    });
  });

  it('UTC parts equal getUTC* methods', () => {
    const utc = new Date(Date.UTC(2026, 5, 30, 23, 59, 59, 123));
    expect(partsInZone(utc, 'UTC')).toEqual({
      year: 2026,
      month: 6,
      day: 30,
      hour: 23,
      minute: 59,
      second: 59,
      ms: 123,
    });
  });

  it('handles a date that crosses calendar boundaries in the user zone', () => {
    // UTC 2026-01-01 00:00 = HKT 2026-01-01 08:00 (still Jan 1)
    // but in America/Los_Angeles (UTC-8) = 2025-12-31 16:00 (prior day!)
    const utc = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 0));
    expect(partsInZone(utc, 'America/Los_Angeles')).toMatchObject({
      year: 2025,
      month: 12,
      day: 31,
      hour: 16,
    });
  });
});

describe('instantFromZoneParts', () => {
  it('round-trips with partsInZone for non-DST zones', () => {
    const utc = new Date(Date.UTC(2026, 0, 15, 1, 30, 45, 678));
    const parts = partsInZone(utc, 'Asia/Hong_Kong');
    const back = instantFromZoneParts(parts, 'Asia/Hong_Kong');
    expect(back.toISOString()).toBe(utc.toISOString());
  });

  it('round-trips through UTC', () => {
    const utc = new Date(Date.UTC(2026, 5, 30, 12, 0, 0, 0));
    const parts = partsInZone(utc, 'UTC');
    expect(instantFromZoneParts(parts, 'UTC').toISOString()).toBe(
      utc.toISOString(),
    );
  });

  it('spring-forward gap: a skipped wall-clock moves forward by the jump', () => {
    // 2026-03-08 02:30 America/New_York doesn't exist — clocks jump
    // 02:00 EST → 03:00 EDT. Like Temporal's "compatible" rule, it becomes
    // 03:30 EDT = UTC 07:30 (the rule and its east-of-UTC cases are tested
    // in packages/shared/src/zoneTime.test.ts).
    const inst = instantFromZoneParts(
      {
        year: 2026,
        month: 3,
        day: 8,
        hour: 2,
        minute: 30,
        second: 0,
        ms: 0,
      },
      'America/New_York',
    );
    expect(inst.toISOString()).toBe('2026-03-08T07:30:00.000Z');
  });

  it('fall-back duplicated hour: returns the earlier (pre-transition) instant', () => {
    // 2026-11-01 01:30 America/New_York is ambiguous — clocks fall back
    // 02:00 EDT → 01:00 EST, so 01:30 occurs twice.
    // Pre-transition (EDT, UTC-4) instant: 2026-11-01 01:30 EDT = UTC 05:30.
    // Post-transition (EST, UTC-5) instant: 2026-11-01 01:30 EST = UTC 06:30.
    // Documented behaviour: returns the earlier — i.e. UTC 05:30 (EDT branch).
    const inst = instantFromZoneParts(
      {
        year: 2026,
        month: 11,
        day: 1,
        hour: 1,
        minute: 30,
        second: 0,
        ms: 0,
      },
      'America/New_York',
    );
    expect(inst.toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });

  it('round-trips across a DST fall-back in America/New_York', () => {
    // November 1, 2026 02:30 AM in NY is ambiguous (1:30 occurs twice
    // when clocks fall back at 02:00). Pick a clearly-unambiguous time.
    // 2026-11-01 04:00 NY (= UTC 09:00, after fall-back). Round-trip
    // should match.
    const parts = {
      year: 2026,
      month: 11,
      day: 1,
      hour: 4,
      minute: 0,
      second: 0,
      ms: 0,
    };
    const inst = instantFromZoneParts(parts, 'America/New_York');
    expect(partsInZone(inst, 'America/New_York')).toEqual(parts);
  });
});

describe('rebaseInstantBetweenZones', () => {
  it('moves the wall-clock from one zone to the other', () => {
    // 2026-01-15 09:00 HKT = UTC 01:00.
    const inst = new Date(Date.UTC(2026, 0, 15, 1, 0, 0, 0));
    // Reinterpret 09:00 as Los Angeles time.
    const rebased = rebaseInstantBetweenZones(
      inst,
      'Asia/Hong_Kong',
      'America/Los_Angeles',
    );
    // 2026-01-15 09:00 PST = UTC 17:00.
    expect(rebased.toISOString()).toBe('2026-01-15T17:00:00.000Z');
  });

  it('round-trips through identity zone', () => {
    const inst = new Date(Date.UTC(2026, 5, 15, 12, 34, 56, 789));
    expect(rebaseInstantBetweenZones(inst, 'UTC', 'UTC').toISOString()).toBe(
      inst.toISOString(),
    );
    expect(
      rebaseInstantBetweenZones(
        inst,
        'Asia/Hong_Kong',
        'Asia/Hong_Kong',
      ).toISOString(),
    ).toBe(inst.toISOString());
  });
});

describe('isValidIanaTimezone', () => {
  it('returns true for valid timezones, false otherwise', () => {
    expect(isValidIanaTimezone('UTC')).toBe(true);
    expect(isValidIanaTimezone('Asia/Hong_Kong')).toBe(true);
    expect(isValidIanaTimezone('Foo/Bar')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);
    expect(isValidIanaTimezone(null)).toBe(false);
  });
});
