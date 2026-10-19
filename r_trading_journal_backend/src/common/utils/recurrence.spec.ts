import { collectDueOccurrences, RecurrenceTemplate } from './recurrence';
import { advanceInZone, frequencyToCalendarUnit } from './timezone';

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

/**
 * Reference implementation of the pre-optimisation walk: iterate the grid
 * from startDate, skip past the watermark, then collect up to `upTo`. The
 * jump-started fast path must reproduce this EXACTLY (NEVER end-type only —
 * end conditions are covered by their own tests above).
 */
function naiveCollect(t: RecurrenceTemplate, tz: string, upTo: Date): Date[] {
  const next = (d: Date): Date =>
    advanceInZone(d, t.interval, frequencyToCalendarUnit(t.frequency), tz);
  let occ = new Date(t.startDate);
  if (t.lastGeneratedDate) {
    while (occ <= t.lastGeneratedDate) occ = next(occ);
  }
  const dates: Date[] = [];
  while (occ <= upTo) {
    dates.push(new Date(occ));
    occ = next(occ);
  }
  return dates;
}

/** The k-th grid point (0-based), iterated exactly like production code. */
function gridPoint(t: RecurrenceTemplate, tz: string, k: number): Date {
  let occ = new Date(t.startDate);
  for (let i = 0; i < k; i++) {
    occ = advanceInZone(
      occ,
      t.interval,
      frequencyToCalendarUnit(t.frequency),
      tz,
    );
  }
  return occ;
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
      // Off-grid watermark (09:41) so the O(1) resume's exact-match latch
      // rejects it and the capped fallback walk runs.
      const result = collectDueOccurrences(
        template({ lastGeneratedDate: new Date('2026-04-01T09:41:00.000Z') }),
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

    it('an aged DAILY template resumes from an on-grid watermark in O(1) (no O(age) walk)', () => {
      // ~10-year-old daily template. The watermark is the 3650th grid point —
      // exactly what generation would have written after its last emission.
      const t = template({
        startDate: new Date('2016-06-15T09:00:00.000Z'),
        lastGeneratedDate: null,
      });
      t.lastGeneratedDate = gridPoint(t, 'UTC', 3650);
      const upTo = advanceInZone(t.lastGeneratedDate, 3, 'day', 'UTC');

      const result = collectDueOccurrences(t, 'UTC', { seedCount: 0, upTo });
      expect(iso(result.dates)).toEqual(iso(naiveCollect(t, 'UTC', upTo)));
      expect(result.dates).toHaveLength(3);
      // The fast path fine-walks only a few steps — this is the O(age) fix.
      expect(result.skipIterations).toBeLessThan(10);
    });

    it('an aged WEEKLY interval-2 template resumes fast and matches the naive walk (Asia/Hong_Kong)', () => {
      const t = template({
        startDate: new Date('2018-01-03T01:30:00.000Z'),
        frequency: 'WEEKLY',
        interval: 2,
        lastGeneratedDate: null,
      });
      t.lastGeneratedDate = gridPoint(t, 'Asia/Hong_Kong', 220);
      const upTo = advanceInZone(
        t.lastGeneratedDate,
        30,
        'day',
        'Asia/Hong_Kong',
      );

      const result = collectDueOccurrences(t, 'Asia/Hong_Kong', {
        seedCount: 0,
        upTo,
      });
      expect(iso(result.dates)).toEqual(
        iso(naiveCollect(t, 'Asia/Hong_Kong', upTo)),
      );
      expect(result.dates.length).toBeGreaterThan(0);
      expect(result.skipIterations).toBeLessThan(10);
    });

    it('the fast path matches the naive walk across DST transitions (America/New_York, daily 09:00)', () => {
      // 09:00 New York = 13:00 UTC in EDT, 14:00 UTC in EST. Window spans the
      // 2025-11-02 fall-back AND the 2026-03-08 spring-forward.
      const t = template({
        startDate: new Date('2024-06-01T13:00:00.000Z'),
        lastGeneratedDate: null,
      });
      t.lastGeneratedDate = gridPoint(t, 'America/New_York', 500); // 2025-10-14
      const upTo = new Date('2026-03-12T00:00:00.000Z');

      const result = collectDueOccurrences(t, 'America/New_York', {
        seedCount: 0,
        upTo,
      });
      const expected = naiveCollect(t, 'America/New_York', upTo);
      expect(iso(result.dates)).toEqual(iso(expected));
      expect(result.skipIterations).toBeLessThan(10);
      // Sanity: the wall-clock hour actually shifted in UTC across fall-back.
      expect(iso(expected)).toContain('2025-11-01T13:00:00.000Z');
      expect(iso(expected)).toContain('2025-11-03T14:00:00.000Z');
    });

    it('a boundary (off-grid) watermark on an aged template falls back to the exact walk', () => {
      const t = template({
        startDate: new Date('2016-06-15T09:00:00.000Z'),
        lastGeneratedDate: null,
      });
      // A create-seeded "now": 41 minutes past a grid point — off-grid.
      const seeded = new Date(
        gridPoint(t, 'UTC', 3650).getTime() + 41 * 60 * 1000,
      );
      t.lastGeneratedDate = seeded;
      const upTo = advanceInZone(seeded, 3, 'day', 'UTC');

      const result = collectDueOccurrences(t, 'UTC', { seedCount: 0, upTo });
      expect(iso(result.dates)).toEqual(iso(naiveCollect(t, 'UTC', upTo)));
      // Exact-match latch rejected the jump → the full walk ran (O(age) once;
      // the first emission puts the template on-grid).
      expect(result.skipIterations).toBeGreaterThan(3000);
    });

    it('a DST-gap morph (daily 02:30 America/New_York): watermark NEAR the gap — jump lands before it, fine-walk replays the morph, fast path stays exact', () => {
      // 02:30 EST on 2026-03-08 does not exist (spring-forward skips 02:00 →
      // 03:00); the iterated grid re-anchors its wall-clock there. With the
      // watermark only ~3 steps past the gap, the margin puts the jump landing
      // BEFORE the transition, so the fine-walk iterates through it exactly
      // like the naive walk — the fast path is taken and is still exact.
      const t = template({
        startDate: new Date('2026-01-10T07:30:00.000Z'), // 02:30 EST
        lastGeneratedDate: null,
      });
      const watermark = gridPoint(t, 'America/New_York', 60); // just past 03-08
      t.lastGeneratedDate = watermark;
      const upTo = advanceInZone(watermark, 3, 'day', 'America/New_York');

      const result = collectDueOccurrences(t, 'America/New_York', {
        seedCount: 0,
        upTo,
      });
      expect(iso(result.dates)).toEqual(
        iso(naiveCollect(t, 'America/New_York', upTo)),
      );
      expect(result.skipIterations).toBeLessThan(10);
      // Sanity: the grid really morphed (wall-clock left 02:30).
      expect(watermark.toISOString().endsWith('07:30:00.000Z')).toBe(false);
    });

    it('a DST-gap morph: watermark FAR past the gap — jump grid diverges, latch rejects, fallback never double-emits', () => {
      // Same template, but the watermark is ~120 steps out, so the jump lands
      // AFTER the transition on the un-morphed 02:30 grid while the true
      // iterated grid runs at the morphed wall-clock. The exact-match latch
      // must reject the fast path and reproduce the naive walk verbatim (a
      // plain unverified jump would emit a same-day duplicate here).
      const t = template({
        startDate: new Date('2026-01-10T07:30:00.000Z'), // 02:30 EST
        lastGeneratedDate: null,
      });
      const watermark = gridPoint(t, 'America/New_York', 120); // ~2026-05-10
      t.lastGeneratedDate = watermark;
      const upTo = advanceInZone(watermark, 3, 'day', 'America/New_York');

      const expected = naiveCollect(t, 'America/New_York', upTo);
      const result = collectDueOccurrences(t, 'America/New_York', {
        seedCount: 0,
        upTo,
      });
      expect(iso(result.dates)).toEqual(iso(expected));
      // The latch really rejected the jump (fallback walked the full grid) —
      // without this, a wrongly-accepted fast path could pass coincidentally.
      expect(result.skipIterations).toBeGreaterThan(50);
      // No two occurrences on the same New York calendar day.
      const days = result.dates.map((d) =>
        d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }),
      );
      expect(new Set(days).size).toBe(days.length);
    });

    it('a time-of-day in the DST fall-back duplicated hour does NOT morph — fast path taken', () => {
      // 01:30 New York exists twice on 2025-11-02; instantFromZoneParts picks
      // the earlier instant, so the iterated grid keeps its wall-clock and the
      // jump grid matches. Pins the ambiguous-hour convention the fast path
      // relies on.
      const t = template({
        startDate: new Date('2025-09-01T05:30:00.000Z'), // 01:30 EDT
        lastGeneratedDate: null,
      });
      t.lastGeneratedDate = gridPoint(t, 'America/New_York', 90); // past 11-02
      const upTo = advanceInZone(
        t.lastGeneratedDate,
        3,
        'day',
        'America/New_York',
      );

      const result = collectDueOccurrences(t, 'America/New_York', {
        seedCount: 0,
        upTo,
      });
      expect(iso(result.dates)).toEqual(
        iso(naiveCollect(t, 'America/New_York', upTo)),
      );
      expect(result.skipIterations).toBeLessThan(10);
    });

    it('a watermark before startDate falls through to the walk and yields startDate first', () => {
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
      expect(result.skipIterations).toBe(0);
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
