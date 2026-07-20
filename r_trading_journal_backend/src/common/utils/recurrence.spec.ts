import { collectDueOccurrences, RecurrenceTemplate } from './recurrence';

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
      expect(result.hitSkipCap).toBe(false);
      expect(result.skipIterations).toBe(0);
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

    it('flags hitSkipCap when the watermark fast-forward exceeds its cap', () => {
      const result = collectDueOccurrences(
        template({ lastGeneratedDate: new Date('2026-04-01T09:00:00.000Z') }),
        'UTC',
        {
          seedCount: 0,
          upTo: new Date('2026-05-01T00:00:00.000Z'),
          maxSkipIterations: 5,
        },
      );
      expect(result.hitSkipCap).toBe(true);
      expect(result.skipIterations).toBe(6);
    });
  });

  describe('grid arithmetic', () => {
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

    it('preserves the wall-clock hour across a DST transition (MONTHLY, Europe/London)', () => {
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

    it('MONTHLY clamps to month-end and the clamped day sticks (iterated grid)', () => {
      // Jan 31 → Feb 28 → Mar 28 → Apr 28: once clamped, iteration re-anchors
      // on the clamped day. This is the long-standing grid semantics — any
      // future optimisation must preserve it (walk, don't jump, for MONTHLY).
      const result = collectDueOccurrences(
        template({
          startDate: new Date('2026-01-31T10:00:00.000Z'),
          frequency: 'MONTHLY',
        }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-04-30T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2026-01-31T10:00:00.000Z',
        '2026-02-28T10:00:00.000Z',
        '2026-03-28T10:00:00.000Z',
        '2026-04-28T10:00:00.000Z',
      ]);
    });

    it('YEARLY on Feb 29 clamps to Feb 28 in non-leap years', () => {
      const result = collectDueOccurrences(
        template({
          startDate: new Date('2024-02-29T09:00:00.000Z'),
          frequency: 'YEARLY',
        }),
        'UTC',
        { seedCount: 0, upTo: new Date('2026-03-01T00:00:00.000Z') },
      );
      expect(iso(result.dates)).toEqual([
        '2024-02-29T09:00:00.000Z',
        '2025-02-28T09:00:00.000Z',
        '2026-02-28T09:00:00.000Z',
      ]);
    });
  });
});
