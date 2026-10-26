import { describe, expect, it } from 'vitest';
import { instantFromZoneParts, partsInZone } from './zoneTime.js';

const at = (tz: string, day: string, time: string): string => {
  const [year, month, d] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return instantFromZoneParts(
    { year, month, day: d, hour, minute, second: 0, ms: 0 },
    tz,
  ).toISOString();
};

describe('instantFromZoneParts', () => {
  it('handles plain days, also far from UTC and with 30/45-minute offsets', () => {
    expect(at('UTC', '2026-05-27', '14:05')).toBe('2026-05-27T14:05:00.000Z');
    expect(at('Asia/Hong_Kong', '2026-06-03', '00:50')).toBe(
      '2026-06-02T16:50:00.000Z',
    );
    expect(at('Pacific/Kiritimati', '2026-06-03', '09:25')).toBe(
      '2026-06-02T19:25:00.000Z',
    );
    expect(at('Asia/Kathmandu', '2026-06-03', '00:00')).toBe(
      '2026-06-02T18:15:00.000Z',
    );
    expect(at('Pacific/Chatham', '2026-06-01', '00:00')).toBe(
      '2026-05-31T11:15:00.000Z',
    );
  });

  // New York 2026: forward at 02:00 on 8 Mar, back at 02:00 on 1 Nov.
  it('uses the offset in force at that time on a DST change day', () => {
    expect(at('America/New_York', '2026-03-08', '00:00')).toBe(
      '2026-03-08T05:00:00.000Z',
    );
    expect(at('America/New_York', '2026-03-08', '03:30')).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    expect(at('America/New_York', '2026-11-01', '00:00')).toBe(
      '2026-11-01T04:00:00.000Z',
    );
    expect(at('America/New_York', '2026-11-01', '02:00')).toBe(
      '2026-11-01T07:00:00.000Z',
    );
  });

  it('moves a skipped time forward, west and east of UTC', () => {
    // New York 02:30 → 03:30 EDT.
    expect(at('America/New_York', '2026-03-08', '02:30')).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    // Sydney 4 Oct 02:30 → 03:30 AEDT (UTC+11).
    expect(at('Australia/Sydney', '2026-10-04', '02:30')).toBe(
      '2026-10-03T16:30:00.000Z',
    );
    // Lord Howe jumps only 30 minutes (02:00 → 02:30): 02:15 → 02:45.
    expect(at('Australia/Lord_Howe', '2026-10-04', '02:15')).toBe(
      '2026-10-03T15:45:00.000Z',
    );
  });

  it('starts a day whose clocks jump at midnight at its first real minute', () => {
    // Santiago 6 Sep 2026: 00:00 (−4) jumps to 01:00 (−3). The day starts at
    // 01:00 −3, never at 23:00 of the day before.
    expect(at('America/Santiago', '2026-09-06', '00:00')).toBe(
      '2026-09-06T04:00:00.000Z',
    );
  });

  it('picks the first of a time that happens twice, west and east of UTC', () => {
    expect(at('America/New_York', '2026-11-01', '01:30')).toBe(
      '2026-11-01T05:30:00.000Z',
    );
    expect(at('Europe/London', '2026-10-25', '01:30')).toBe(
      '2026-10-25T00:30:00.000Z',
    );
    expect(at('Australia/Sydney', '2026-04-05', '02:30')).toBe(
      '2026-04-04T15:30:00.000Z',
    );
  });

  it('reads an offset with seconds exactly (Monrovia, UTC−0:44:30 until 1972)', () => {
    expect(at('Africa/Monrovia', '1960-01-01', '00:00')).toBe(
      '1960-01-01T00:44:30.000Z',
    );
  });

  it('keeps milliseconds', () => {
    expect(
      instantFromZoneParts(
        {
          year: 2026,
          month: 1,
          day: 15,
          hour: 9,
          minute: 30,
          second: 45,
          ms: 678,
        },
        'Asia/Hong_Kong',
      ).toISOString(),
    ).toBe('2026-01-15T01:30:45.678Z');
  });

  // Every real time must come back to itself, in zones with every kind of
  // change, on every day of a year (a check of the whole rule, not one case).
  it('is the exact opposite of partsInZone for every hour of 2026', () => {
    const zones = [
      'America/New_York',
      'America/Santiago',
      'Europe/London',
      'Australia/Sydney',
      'Australia/Lord_Howe',
      'Asia/Kolkata',
      'Pacific/Chatham',
    ];
    const bad: string[] = [];
    for (const tz of zones) {
      for (
        let t = Date.UTC(2026, 0, 1);
        t < Date.UTC(2027, 0, 1);
        t += 3_600_000
      ) {
        const back = instantFromZoneParts(partsInZone(new Date(t), tz), tz);
        // A time that happens twice comes back as the first one.
        const first = partsInZone(new Date(t - 3_600_000), tz);
        const same = partsInZone(new Date(t), tz);
        const repeated = first.hour === same.hour && first.day === same.day;
        if (back.getTime() !== t && !repeated) {
          bad.push(`${tz} ${new Date(t).toISOString()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});
