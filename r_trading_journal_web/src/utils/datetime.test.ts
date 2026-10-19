import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatTime,
  defaultEntryTime,
  combineLocalDateWithTime,
  localDateForDisplay,
} from './datetime';

// Fixed ISO instant used across tests: 2026-05-27 14:30:00 UTC
const INSTANT = '2026-05-27T14:30:00.000Z';

describe('formatDate', () => {
  it('formats in UTC', () => {
    expect(formatDate(INSTANT, 'UTC')).toBe('2026-05-27');
  });

  it('formats in a positive-offset zone (Asia/Tokyo +09:00)', () => {
    // 14:30 UTC → 23:30 JST, still May 27
    expect(formatDate(INSTANT, 'Asia/Tokyo')).toBe('2026-05-27');
  });

  it('formats in a negative-offset zone (America/New_York EDT −04:00)', () => {
    // 14:30 UTC → 10:30 EDT, still May 27
    expect(formatDate(INSTANT, 'America/New_York')).toBe('2026-05-27');
  });

  it('rolls the day forward in zones ahead of UTC', () => {
    // 2026-05-27 23:00 UTC → 2026-05-28 08:00 in Asia/Tokyo (+09:00)
    expect(formatDate('2026-05-27T23:00:00.000Z', 'Asia/Tokyo')).toBe(
      '2026-05-28',
    );
  });

  it('accepts a Date object', () => {
    expect(formatDate(new Date(INSTANT), 'UTC')).toBe('2026-05-27');
  });
});

describe('formatTime', () => {
  it('formats as 24-hour time in UTC', () => {
    // 14:30 UTC → "14:30"
    expect(formatTime(INSTANT, 'UTC')).toBe('14:30');
  });

  it('applies TZ offset (Asia/Hong_Kong +08:00)', () => {
    // 14:30 UTC → 22:30 HKT → "22:30"
    expect(formatTime(INSTANT, 'Asia/Hong_Kong')).toBe('22:30');
  });

  it('pads single-digit hours (00:30 UTC)', () => {
    expect(formatTime('2026-05-27T00:30:00.000Z', 'UTC')).toBe('00:30');
  });
});

describe('formatDateTime', () => {
  it('produces YYYY-MM-DD HH:MM', () => {
    expect(formatDateTime(INSTANT, 'UTC')).toBe('2026-05-27 14:30');
  });

  it('applies TZ offset in both date and time', () => {
    // 23:00 UTC in Tokyo (+09:00) = 08:00 next day
    expect(formatDateTime('2026-05-27T23:00:00.000Z', 'Asia/Tokyo')).toBe(
      '2026-05-28 08:00',
    );
  });
});

describe('defaultEntryTime', () => {
  // Default path (no fixed time): returns the current instant ("now"), which the
  // caller projects into the journal TZ for the date + time fields.
  describe('default → current instant', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns the current instant unchanged (TZ-agnostic)', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-05-27T14:30:00.000Z'));
      // The instant is "now" regardless of the TZ passed — the TZ only matters
      // when the caller renders the date/time.
      expect(defaultEntryTime('Asia/Hong_Kong').toISOString()).toBe(
        '2026-05-27T14:30:00.000Z',
      );
      expect(defaultEntryTime('America/New_York').toISOString()).toBe(
        '2026-05-27T14:30:00.000Z',
      );
    });

    it('renders as today + the current wall-clock in the journal TZ', () => {
      vi.useFakeTimers();
      // 23:30 UTC is already the NEXT calendar day (08:30) in Tokyo (+09:00) —
      // proves the seeded date/time follow "now" in the TZ, not in UTC.
      vi.setSystemTime(new Date('2026-05-27T23:30:00.000Z'));
      const d = defaultEntryTime('Asia/Tokyo');
      expect(formatDate(d, 'Asia/Tokyo')).toBe('2026-05-28');
      expect(formatTime(d, 'Asia/Tokyo')).toBe('08:30');
    });
  });

  // Override path: today at a fixed wall-clock time in the TZ (used by the
  // recurring-schedule forms, which keep a clean 09:00 anchor).
  describe('fixed-time override → today at that wall-clock in TZ', () => {
    it('returns a Date whose UTC equivalent corresponds to 09:00 in the given TZ', () => {
      const d = defaultEntryTime('Asia/Hong_Kong', '09:00'); // +08:00, no DST
      // 09:00 HKT = 01:00 UTC
      expect(d.getUTCHours()).toBe(1);
      expect(d.getUTCMinutes()).toBe(0);
    });

    it('returns a Date whose UTC equivalent corresponds to 09:00 UTC', () => {
      const d = defaultEntryTime('UTC', '09:00');
      expect(d.getUTCHours()).toBe(9);
      expect(d.getUTCMinutes()).toBe(0);
    });

    it('honours a non-09:00 wall-clock override (14:05 in UTC)', () => {
      const d = defaultEntryTime('UTC', '14:05');
      expect(d.getUTCHours()).toBe(14);
      expect(d.getUTCMinutes()).toBe(5);
    });

    it('handles a negative-offset zone (America/New_York, UTC-5 standard / UTC-4 DST)', () => {
      const d = defaultEntryTime('America/New_York', '09:00');
      // Verify the result represents 09:00 in New York by formatting it back.
      const h = new Intl.DateTimeFormat('en', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: false,
        timeZone: 'America/New_York',
      }).format(d);
      // formatToParts doesn't give a reliable single string, so check via Intl.
      expect(h).toMatch(/^09:00$/);
    });

    it('handles a half-hour offset zone (Asia/Kolkata, UTC+5:30)', () => {
      const d = defaultEntryTime('Asia/Kolkata', '09:00');
      // 09:00 IST = 03:30 UTC
      expect(d.getUTCHours()).toBe(3);
      expect(d.getUTCMinutes()).toBe(30);
    });

    it('handles a large positive offset that causes UTC rollback to the previous day (Pacific/Kiritimati, UTC+14)', () => {
      const d = defaultEntryTime('Pacific/Kiritimati', '09:00');
      // 09:00 LINT (UTC+14) = 09:00 - 14h = -5h UTC = 19:00 previous UTC day.
      // Date.UTC must roll back the day — result is valid (no NaN, no hour > 23).
      expect(d.getUTCHours()).toBe(19);
      expect(d.getUTCMinutes()).toBe(0);
      expect(isNaN(d.getTime())).toBe(false);
    });

    it('falls back to 00:00 on a malformed time string', () => {
      const d = defaultEntryTime('UTC', '99:99');
      expect(d.getUTCHours()).toBe(0);
      expect(d.getUTCMinutes()).toBe(0);
    });
  });
});

describe('combineLocalDateWithTime', () => {
  // Tests use UTC timezone so browser-local == UTC (test env invariant).

  it('combines a browser-local date with an HH:MM time in the journal TZ', () => {
    // May 27, 2026 + 14:05 UTC → 2026-05-27T14:05:00Z
    const date = new Date(2026, 4, 27); // browser-local May 27
    const result = combineLocalDateWithTime(date, '14:05', 'UTC');
    expect(result.getUTCFullYear()).toBe(2026);
    expect(result.getUTCMonth()).toBe(4);
    expect(result.getUTCDate()).toBe(27);
    expect(result.getUTCHours()).toBe(14);
    expect(result.getUTCMinutes()).toBe(5);
    expect(result.getUTCSeconds()).toBe(0);
  });

  it('applies a positive TZ offset (Asia/Hong_Kong +08:00)', () => {
    // 09:00 HKT on May 27 = 01:00 UTC on May 27
    const date = new Date(2026, 4, 27);
    const result = combineLocalDateWithTime(date, '09:00', 'Asia/Hong_Kong');
    expect(result.getUTCHours()).toBe(1);
    expect(result.getUTCMinutes()).toBe(0);
  });

  it('falls back to 00:00 in the journal TZ when timeHHMM is malformed', () => {
    const date = new Date(2026, 4, 27);
    expect(combineLocalDateWithTime(date, '9:5', 'UTC').getUTCHours()).toBe(0);
    expect(combineLocalDateWithTime(date, '99:99', 'UTC').getUTCMinutes()).toBe(
      0,
    );
    expect(combineLocalDateWithTime(date, '', 'UTC').getUTCHours()).toBe(0);
  });

  it('rejects out-of-range times (24:00, 12:60)', () => {
    const date = new Date(2026, 4, 27);
    expect(combineLocalDateWithTime(date, '24:00', 'UTC').getUTCHours()).toBe(
      0,
    );
    expect(combineLocalDateWithTime(date, '12:60', 'UTC').getUTCMinutes()).toBe(
      0,
    );
  });

  it('does not mutate the input date', () => {
    const date = new Date(2026, 4, 27, 8, 45);
    combineLocalDateWithTime(date, '14:05', 'UTC');
    expect(date.getHours()).toBe(8);
    expect(date.getMinutes()).toBe(45);
  });

  it('handles day rollback for large positive offset (Pacific/Kiritimati, UTC+14)', () => {
    // 09:00 UTC+14 on May 27 = 19:00 UTC on May 26
    const date = new Date(2026, 4, 27);
    const result = combineLocalDateWithTime(
      date,
      '09:00',
      'Pacific/Kiritimati',
    );
    expect(result.getUTCDate()).toBe(26);
    expect(result.getUTCHours()).toBe(19);
    expect(isNaN(result.getTime())).toBe(false);
  });

  // Regression: early-morning wall-clock in a positive-offset TZ makes
  // `totalMin = h*60 + min − offset` negative AND not a multiple of 60. The old
  // `Date.UTC(…, Math.floor(totalMin/60), totalMin % 60)` decomposition was
  // wrong there (JS `%` yields a negative remainder that disagrees with
  // `floor`), landing the result a full hour early — so editing a txn to e.g.
  // 00:50 in UTC+8 silently produced the WRONG instant. The earlier UTC+14
  // test never caught it because 09:00 → totalMin = −300 IS a multiple of 60.
  it('handles early-morning time in a positive-offset TZ (UTC+8 00:50 → prior UTC day, not an hour early)', () => {
    // 00:50 HKT on Jun 3 = 16:50 UTC on Jun 2.
    const date = new Date(2026, 5, 3); // browser-local Jun 3
    const result = combineLocalDateWithTime(date, '00:50', 'Asia/Hong_Kong');
    expect(result.toISOString()).toBe('2026-06-02T16:50:00.000Z');
  });

  it('handles negative non-whole-hour totalMin for a large fractional-ish offset (UTC+14 09:25)', () => {
    // 09:25 UTC+14 on Jun 3 = 19:25 UTC on Jun 2 (totalMin = −275, not ÷60).
    const date = new Date(2026, 5, 3);
    const result = combineLocalDateWithTime(
      date,
      '09:25',
      'Pacific/Kiritimati',
    );
    expect(result.toISOString()).toBe('2026-06-02T19:25:00.000Z');
  });
});

describe('localDateForDisplay', () => {
  it('returns a browser-local Date with the same calendar day as the UTC instant in the journal TZ', () => {
    // 2026-05-27T01:00:00Z = 09:00 HKT = May 27 in HKT
    const d = localDateForDisplay(
      new Date('2026-05-27T01:00:00Z'),
      'Asia/Hong_Kong',
    );
    // In browser-local (UTC in test env), should be May 27
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(4); // May
    expect(d.getDate()).toBe(27);
  });

  it('handles day-cross when journal TZ is behind UTC', () => {
    // 2026-05-27T03:00:00Z = 2026-05-26 23:00 EDT (UTC-4)
    const d = localDateForDisplay(
      new Date('2026-05-27T03:00:00Z'),
      'America/New_York',
    );
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(4);
    expect(d.getDate()).toBe(26); // May 26 in NY
  });

  it('handles day-cross when journal TZ is ahead of UTC', () => {
    // 2026-05-27T23:00:00Z = 2026-05-28 08:00 JST (+09:00)
    const d = localDateForDisplay(
      new Date('2026-05-27T23:00:00Z'),
      'Asia/Tokyo',
    );
    expect(d.getDate()).toBe(28); // May 28 in Tokyo
  });
});
