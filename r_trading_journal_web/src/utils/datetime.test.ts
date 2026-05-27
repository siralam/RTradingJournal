import { describe, it, expect } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatTime,
  defaultEntryTime,
} from './datetime';

// Fixed ISO instant used across tests: 2026-05-27 14:30:00 UTC
const INSTANT = '2026-05-27T14:30:00.000Z';

describe('formatDate', () => {
  it('formats in UTC', () => {
    // 14:30 UTC → still May 27 in UTC
    expect(formatDate(INSTANT, 'UTC')).toBe('May 27, 2026');
  });

  it('formats in a positive-offset zone (Asia/Tokyo +09:00)', () => {
    // 14:30 UTC → 23:30 JST, still May 27
    expect(formatDate(INSTANT, 'Asia/Tokyo')).toBe('May 27, 2026');
  });

  it('formats in a negative-offset zone (America/New_York EDT −04:00)', () => {
    // 14:30 UTC → 10:30 EDT, still May 27
    expect(formatDate(INSTANT, 'America/New_York')).toBe('May 27, 2026');
  });

  it('rolls the day forward in zones ahead of UTC', () => {
    // 2026-05-27 23:00 UTC → 2026-05-28 08:00 in Asia/Tokyo (+09:00)
    expect(formatDate('2026-05-27T23:00:00.000Z', 'Asia/Tokyo')).toBe(
      'May 28, 2026',
    );
  });

  it('accepts a Date object', () => {
    expect(formatDate(new Date(INSTANT), 'UTC')).toBe('May 27, 2026');
  });
});

describe('formatTime', () => {
  it('formats as 12-hour time in UTC', () => {
    // 14:30 UTC → "2:30 PM"
    expect(formatTime(INSTANT, 'UTC')).toBe('2:30 PM');
  });

  it('applies TZ offset (Asia/Hong_Kong +08:00)', () => {
    // 14:30 UTC → 22:30 HKT → "10:30 PM"
    expect(formatTime(INSTANT, 'Asia/Hong_Kong')).toBe('10:30 PM');
  });
});

describe('formatDateTime', () => {
  it('includes date and time components', () => {
    const result = formatDateTime(INSTANT, 'UTC');
    expect(result).toContain('May 27, 2026');
    expect(result).toContain('2:30 PM');
  });
});

describe('defaultEntryTime', () => {
  it('returns a Date whose UTC equivalent corresponds to 09:00 in the given TZ', () => {
    const d = defaultEntryTime('Asia/Hong_Kong'); // +08:00, no DST
    // 09:00 HKT = 01:00 UTC
    expect(d.getUTCHours()).toBe(1);
    expect(d.getUTCMinutes()).toBe(0);
  });

  it('returns a Date whose UTC equivalent corresponds to 09:00 UTC', () => {
    const d = defaultEntryTime('UTC');
    expect(d.getUTCHours()).toBe(9);
    expect(d.getUTCMinutes()).toBe(0);
  });

  it('handles a negative-offset zone (America/New_York, UTC-5 standard / UTC-4 DST)', () => {
    const d = defaultEntryTime('America/New_York');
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
    const d = defaultEntryTime('Asia/Kolkata');
    // 09:00 IST = 03:30 UTC
    expect(d.getUTCHours()).toBe(3);
    expect(d.getUTCMinutes()).toBe(30);
  });

  it('handles a large positive offset that causes UTC rollback to the previous day (Pacific/Kiritimati, UTC+14)', () => {
    const d = defaultEntryTime('Pacific/Kiritimati');
    // 09:00 LINT (UTC+14) = 09:00 - 14h = -5h UTC = 19:00 previous UTC day.
    // Date.UTC must roll back the day — result is valid (no NaN, no hour > 23).
    expect(d.getUTCHours()).toBe(19);
    expect(d.getUTCMinutes()).toBe(0);
    expect(isNaN(d.getTime())).toBe(false);
  });
});
