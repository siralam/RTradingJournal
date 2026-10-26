import {
  collectDueOccurrences,
  occurrenceAt,
  RecurrenceTemplate,
} from './recurrence';

function template(
  overrides: Partial<RecurrenceTemplate> = {},
): RecurrenceTemplate {
  return {
    startDate: new Date('2026-01-01T09:00:00.000Z'),
    frequency: 'DAILY',
    interval: 1,
    endType: 'NEVER',
    endCount: null,
    endDate: null,
    lastGeneratedDate: null,
    ...overrides,
  };
}

function iso(dates: Date[]): string[] {
  return dates.map((d) => d.toISOString());
}

describe('collectDueOccurrences', () => {
  describe('watermark handling', () => {
    it('starts at startDate inclusively when the watermark is null', () => {
      const result = collectDueOccurrences(template(), 'UTC', {
        seedCount: 0,
        upTo: new Date('2026-01-03T09:00:00.000Z'),
      });
      expect(iso(result.dates)).toEqual([
        '2026-01-01T09:00:00.000Z',
        '2026-01-02T09:00:00.000Z',
        '2026-01-03T09:00:00.000Z',
      ]);
      expect(result.hitRunCap).toBe(false);
    });

    it('generates nothing for a future-dated startDate', () => {
      const result = collectDueOccurrences(
        template({ startDate: new Date('2026-06-01T09:00:00.000Z') }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-10T00:00:00.000Z') },
      );
      expect(result.dates).toEqual([]);
    });

    it('resumes after an on-grid watermark (the last emitted occurrence)', () => {
      const result = collectDueOccurrences(
        template({ lastGeneratedDate: new Date('2026-01-05T09:00:00.000Z') }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-07T09:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-06T09:00:00.000Z',
        '2026-01-07T09:00:00.000Z',
      ]);
    });

    it('stays grid-aligned past a boundary (off-grid) watermark, e.g. the "now" seeded at create', () => {
      // Watermark 10:30 sits between the Jan 5 and Jan 6 09:00 grid points —
      // the next occurrence is Jan 6 09:00 (grid-anchored), NOT watermark+1d.
      const result = collectDueOccurrences(
        template({ lastGeneratedDate: new Date('2026-01-05T10:30:00.000Z') }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-06T09:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual(['2026-01-06T09:00:00.000Z']);
    });

    it('an occurrence exactly equal to the watermark is treated as already handled', () => {
      const result = collectDueOccurrences(
        template({ lastGeneratedDate: new Date('2026-01-01T09:00:00.000Z') }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-01T09:00:00.000Z') },
      );
      expect(result.dates).toEqual([]);
    });
  });

  describe('end conditions', () => {
    it('NEVER generates up to and including upTo', () => {
      const result = collectDueOccurrences(template(), 'UTC', {
        seedCount: 0,
        upTo: new Date('2026-01-05T08:59:59.000Z'),
      });
      // Jan 5 09:00 is after upTo → four occurrences.
      expect(result.dates).toHaveLength(4);
    });

    it('AFTER_COUNT stops once seedCount + emitted reaches endCount', () => {
      const result = collectDueOccurrences(
        template({ endType: 'AFTER_COUNT', endCount: 5 }),
        'UTC',
        { seedCount: 3, upTo: new Date('2026-02-01T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-01T09:00:00.000Z',
        '2026-01-02T09:00:00.000Z',
      ]);
    });

    it('AFTER_COUNT generates nothing when the quota is already consumed', () => {
      const result = collectDueOccurrences(
        template({ endType: 'AFTER_COUNT', endCount: 3 }),
        'UTC',
        { seedCount: 3, upTo: new Date('2026-02-01T00:00:00.000Z') },
      );
      expect(result.dates).toEqual([]);
    });

    it('AFTER_COUNT with a null endCount stops immediately (defensive: DTO validation forbids it)', () => {
      const result = collectDueOccurrences(
        template({ endType: 'AFTER_COUNT', endCount: null }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-02-01T00:00:00.000Z') },
      );
      expect(result.dates).toEqual([]);
    });

    it('ON_DATE with a null endDate never stops before upTo (defensive: DTO validation forbids it)', () => {
      const result = collectDueOccurrences(
        template({ endType: 'ON_DATE', endDate: null }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-03T09:00:00.000Z') },
      );
      expect(result.dates).toHaveLength(3);
    });

    it('ON_DATE includes an occurrence exactly on endDate and stops after it', () => {
      const result = collectDueOccurrences(
        template({
          endType: 'ON_DATE',
          endDate: new Date('2026-01-02T09:00:00.000Z'),
        }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-02-01T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-01T09:00:00.000Z',
        '2026-01-02T09:00:00.000Z',
      ]);
    });
  });

  describe('caps', () => {
    it('flags hitRunCap and truncates when the per-run cap is reached', () => {
      const result = collectDueOccurrences(template(), 'UTC', {
        seedCount: 0,
        upTo: new Date('2026-03-01T00:00:00.000Z'),
        maxPerRun: 2,
      });
      expect(result.dates).toHaveLength(2);
      expect(result.hitRunCap).toBe(true);
    });
  });

  describe('the schedule comes from the template, never from the last entry', () => {
    it('spaces WEEKLY interval-2 occurrences 14 days apart', () => {
      const result = collectDueOccurrences(
        template({ frequency: 'WEEKLY', interval: 2 }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-01-30T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-01T09:00:00.000Z',
        '2026-01-15T09:00:00.000Z',
        '2026-01-29T09:00:00.000Z',
      ]);
    });

    it('keeps the clock time across a DST change (MONTHLY, Europe/London)', () => {
      // 09:00 London = 09:00 UTC in winter (GMT), 08:00 UTC in summer (BST,
      // from 2026-03-29).
      const result = collectDueOccurrences(
        template({
          startDate: new Date('2026-01-15T09:00:00.000Z'),
          frequency: 'MONTHLY',
        }),
        'Europe/London',
        { seedCount: 0, upTo: new Date('2026-04-20T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-15T09:00:00.000Z',
        '2026-02-15T09:00:00.000Z',
        '2026-03-15T09:00:00.000Z',
        '2026-04-15T08:00:00.000Z',
      ]);
    });

    it("MONTHLY on the 31st uses a short month's last day for that month only", () => {
      const result = collectDueOccurrences(
        template({
          startDate: new Date('2026-01-31T10:00:00.000Z'),
          frequency: 'MONTHLY',
        }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-06-01T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-31T10:00:00.000Z',
        '2026-02-28T10:00:00.000Z',
        '2026-03-31T10:00:00.000Z',
        '2026-04-30T10:00:00.000Z',
        '2026-05-31T10:00:00.000Z',
      ]);
    });

    it('MONTHLY interval 3 crosses the year end', () => {
      const t = template({
        startDate: new Date('2025-11-30T10:00:00.000Z'),
        frequency: 'MONTHLY',
        interval: 3,
      });
      expect(
        [0, 1, 2].map((n) => occurrenceAt(t, 'UTC', n).toISOString()),
      ).toEqual([
        '2025-11-30T10:00:00.000Z',
        '2026-02-28T10:00:00.000Z',
        '2026-05-30T10:00:00.000Z',
      ]);
    });

    it('YEARLY on Feb 29 uses Feb 28 in other years, and Feb 29 again in a leap year', () => {
      const t = template({
        startDate: new Date('2024-02-29T09:00:00.000Z'),
        frequency: 'YEARLY',
      });
      expect(
        [0, 1, 4].map((n) => occurrenceAt(t, 'UTC', n).toISOString()),
      ).toEqual([
        '2024-02-29T09:00:00.000Z',
        '2025-02-28T09:00:00.000Z',
        '2028-02-29T09:00:00.000Z',
      ]);
    });

    it('a time the DST day skips moves forward on that day only (daily 02:30 New York)', () => {
      // 2026-03-08: New York clocks jump 02:00 → 03:00.
      const result = collectDueOccurrences(
        template({ startDate: new Date('2026-03-07T07:30:00.000Z') }), // 02:30 EST
        'America/New_York',
        { seedCount: 0, upTo: new Date('2026-03-10T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-03-07T07:30:00.000Z', // 02:30 EST
        '2026-03-08T07:30:00.000Z', // 03:30 EDT — 02:30 does not exist
        '2026-03-09T06:30:00.000Z', // 02:30 EDT — back to 02:30
      ]);
    });

    it('a time the DST day has twice is made once (daily 01:30 New York)', () => {
      // 2025-11-02: New York clocks go back 02:00 → 01:00.
      const result = collectDueOccurrences(
        template({ startDate: new Date('2025-11-01T05:30:00.000Z') }), // 01:30 EDT
        'America/New_York',
        { seedCount: 0, upTo: new Date('2025-11-04T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2025-11-01T05:30:00.000Z',
        '2025-11-02T05:30:00.000Z', // the first 01:30 (EDT)
        '2025-11-03T06:30:00.000Z', // 01:30 EST
      ]);
    });

    it('a watermark before startDate yields startDate first', () => {
      const t = template({
        startDate: new Date('2026-01-10T09:00:00.000Z'),
        lastGeneratedDate: new Date('2025-12-01T14:00:00.000Z'),
      });
      const result = collectDueOccurrences(t, 'UTC', {
        seedCount: 0,
        upTo: new Date('2026-01-11T09:00:00.000Z'),
      });
      expect(iso(result.dates)).toEqual([
        '2026-01-10T09:00:00.000Z',
        '2026-01-11T09:00:00.000Z',
      ]);
    });

    it('occurrence 0 is the start itself, even the second of a repeated time', () => {
      // 2026-11-01 01:30 EST — the SECOND 01:30 in New York that day.
      const t = template({ startDate: new Date('2026-11-01T06:30:00.000Z') });
      expect(occurrenceAt(t, 'America/New_York', 0).toISOString()).toBe(
        '2026-11-01T06:30:00.000Z',
      );
      expect(occurrenceAt(t, 'America/New_York', 1).toISOString()).toBe(
        '2026-11-02T06:30:00.000Z',
      );
    });

    it('makes one entry when a zone skips a whole day (Samoa, 30 Dec 2011)', () => {
      // Samoa jumped from 29 Dec to 31 Dec 2011: "30 Dec 09:00" moves onto
      // 31 Dec 09:00, the same instant as the next occurrence.
      const result = collectDueOccurrences(
        template({ startDate: new Date('2011-12-27T19:00:00.000Z') }), // 28 Dec 09:00 −10
        'Pacific/Apia',
        { seedCount: 0, upTo: new Date('2012-01-01T00:00:00.000Z') },
      );
      const times = result.dates.map((d) => d.getTime());
      expect(new Set(times).size).toBe(times.length);
      expect(iso(result.dates)).toContain('2011-12-30T19:00:00.000Z'); // 31 Dec 09:00 +14
    });

    // The scheduler jumps straight to the next occurrence after the watermark.
    // Check that jump against plain counting from occurrence 0, for watermarks
    // on, just before and just after occurrences, over years and DST changes.
    it.each([
      ['DAILY', 1, 'America/New_York', '2016-06-15T13:00:00.000Z'],
      ['DAILY', 3, 'Australia/Sydney', '2019-03-02T23:15:00.000Z'],
      ['WEEKLY', 2, 'Asia/Hong_Kong', '2018-01-03T01:30:00.000Z'],
      ['MONTHLY', 1, 'Europe/London', '2015-01-31T00:30:00.000Z'],
      ['MONTHLY', 5, 'America/Santiago', '2017-08-29T04:00:00.000Z'],
      ['YEARLY', 1, 'UTC', '2000-02-29T12:00:00.000Z'],
    ] as const)(
      'jumps to the same occurrence as counting from the start (%s every %i, %s)',
      (frequency, interval, tz, start) => {
        const t = template({ startDate: new Date(start), frequency, interval });
        const bad: string[] = [];
        for (const k of [0, 1, 2, 7, 40, 41, 120, 121]) {
          const occ = occurrenceAt(t, tz, k).getTime();
          for (const delta of [-1, 0, 1, -3_600_000, 3_600_000]) {
            const watermark = new Date(occ + delta);
            let expected = 0;
            while (occurrenceAt(t, tz, expected) <= watermark) expected++;
            const want = occurrenceAt(t, tz, expected);
            const result = collectDueOccurrences(
              { ...t, lastGeneratedDate: watermark },
              tz,
              { seedCount: 0, upTo: want },
            );
            if (
              result.dates.length !== 1 ||
              result.dates[0].getTime() !== want.getTime()
            ) {
              bad.push(`k=${k} delta=${delta}`);
            }
          }
        }
        expect(bad).toEqual([]);
      },
    );
  });
});
