import { snapLegacyWatermark } from './legacy-recurrence';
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

const snap = (
  t: RecurrenceTemplate,
  tz: string,
  lastEntry: Date | null = null,
) => snapLegacyWatermark(t, tz, lastEntry)?.toISOString() ?? null;

// Watermarks written by the old scheduler, which worked out each occurrence
// from the one before it. The snap replays that schedule to find which
// occurrence the watermark was, and returns the same occurrence on the new one.
describe('snapLegacyWatermark', () => {
  it('maps a "31st" schedule stuck on the 28th to the 31st (real dev data shape)', () => {
    // Old: 31 Jan, 28 Feb, 28 Mar, … 28 Sep. The 28 Sep entry is September's.
    const t = template({
      startDate: new Date('2026-01-31T16:00:00.000Z'),
      frequency: 'MONTHLY',
      lastGeneratedDate: new Date('2026-09-28T16:00:00.000Z'),
    });
    expect(snap(t, 'UTC')).toBe('2026-09-30T16:00:00.000Z');
    // So the next entry is October's, on the 31st — not a second September.
    const next = collectDueOccurrences(
      { ...t, lastGeneratedDate: snapLegacyWatermark(t, 'UTC', null) },
      'UTC',
      { seedCount: 0, upTo: new Date('2026-12-31T23:00:00.000Z') },
    );
    expect(next.dates.map((d) => d.toISOString().slice(0, 10))).toEqual([
      '2026-10-31',
      '2026-11-30',
      '2026-12-31',
    ]);
  });

  it('maps a yearly 29 Feb schedule stuck on the 28th', () => {
    const t = template({
      startDate: new Date('2024-02-29T09:00:00.000Z'),
      frequency: 'YEARLY',
      lastGeneratedDate: new Date('2026-02-28T09:00:00.000Z'),
    });
    expect(snap(t, 'UTC')).toBe('2026-02-28T09:00:00.000Z');
  });

  it('maps a daily time that DST moved an hour back (New York 02:30 → 01:30)', () => {
    // From 8 Mar the old scheduler ran at 01:30 every day.
    const t = template({
      startDate: new Date('2026-01-10T07:30:00.000Z'), // 02:30 EST
      lastGeneratedDate: new Date('2026-10-19T05:30:00.000Z'), // 01:30 EDT
    });
    expect(snap(t, 'America/New_York')).toBe('2026-10-19T06:30:00.000Z'); // 02:30 EDT
  });

  it('maps a daily time that DST moved an hour forward (Sydney 02:30 → 03:30)', () => {
    const t = template({
      startDate: new Date('2026-05-31T16:30:00.000Z'), // 1 Jun 02:30 AEST
      lastGeneratedDate: new Date('2026-10-19T16:30:00.000Z'), // 20 Oct 03:30 AEDT
    });
    expect(snap(t, 'Australia/Sydney')).toBe('2026-10-19T15:30:00.000Z'); // 20 Oct 02:30
  });

  it('maps a drift onto the day before (Santiago 00:30 → 23:30)', () => {
    // 6 Sep 2026 has no 00:00–00:59 in Santiago; the old rule moved 00:30 to
    // 23:30 the day before, and stayed there.
    const t = template({
      startDate: new Date('2026-08-01T04:30:00.000Z'), // 00:30 −4
      lastGeneratedDate: new Date('2026-10-25T02:30:00.000Z'), // 24 Oct 23:30 −3
    });
    expect(snap(t, 'America/Santiago')).toBe('2026-10-25T03:30:00.000Z'); // 25 Oct 00:30
  });

  it('keeps a watermark that never drifted', () => {
    const t = template({
      lastGeneratedDate: new Date('2026-03-05T09:00:00.000Z'),
    });
    expect(snap(t, 'UTC')).toBe('2026-03-05T09:00:00.000Z');
  });

  it('keeps a create-time "now" seed, so a later occurrence that day still comes', () => {
    const t = template({
      lastGeneratedDate: new Date('2026-03-05T08:00:00.123Z'),
    });
    expect(snap(t, 'UTC')).toBe('2026-03-05T08:00:00.123Z');
  });

  // When the old schedule cannot be rebuilt, the real last entry decides:
  // its period is done.
  it('uses the last entry when the timezone changed since it (no replay match)', () => {
    // UTC "31st" schedule stuck on the 28th; the user then switched to
    // London without shifting. In London the old schedule cannot be rebuilt,
    // but the last entry (28 Sep) says September is done.
    const t = template({
      startDate: new Date('2026-01-31T12:00:00.000Z'),
      frequency: 'MONTHLY',
      lastGeneratedDate: new Date('2026-09-28T12:00:00.000Z'),
    });
    const lastEntry = new Date('2026-09-28T12:00:00.000Z');
    expect(snap(t, 'Europe/London', lastEntry)).toBe(
      '2026-09-30T11:00:00.000Z', // 30 Sep 12:00 BST
    );
  });

  it('never makes a second entry in the period of the last entry after a schedule edit', () => {
    // Monthly on the 1st, last entry 1 Oct; then the start moved to the 3rd.
    // October already has its entry, so the next is 3 Nov.
    const t = template({
      startDate: new Date('2026-01-03T09:00:00.000Z'),
      frequency: 'MONTHLY',
      lastGeneratedDate: new Date('2026-10-01T09:00:00.000Z'),
    });
    expect(snap(t, 'UTC', new Date('2026-10-01T09:00:00.000Z'))).toBe(
      '2026-10-03T09:00:00.000Z',
    );
  });

  it('keeps the watermark when the last entry is in an earlier period', () => {
    // A seed after the last entry: the seed decides, as before.
    const t = template({
      lastGeneratedDate: new Date('2026-03-05T08:00:00.123Z'),
    });
    expect(snap(t, 'UTC', new Date('2026-03-01T09:00:00.000Z'))).toBe(
      '2026-03-05T08:00:00.123Z',
    );
  });

  it('keeps a null watermark', () => {
    expect(snapLegacyWatermark(template(), 'UTC', null)).toBeNull();
  });
});
