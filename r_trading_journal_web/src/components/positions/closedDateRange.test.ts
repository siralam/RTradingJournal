import { describe, it, expect } from 'vitest';
import type { DateRangeValue } from '../ds';
import { presetToDateRange } from './closedDateRange';

const now = new Date('2026-06-15T12:00:00.000Z');
const v = (
  preset: DateRangeValue['preset'],
  from = '',
  to = '',
): DateRangeValue => ({ preset, custom: { from, to } });

describe('presetToDateRange — journal-tz instant bounds (ADR-30)', () => {
  it("'all' has no bounds", () => {
    expect(presetToDateRange(v('all'), now, 'UTC')).toEqual({});
  });

  // UTC journal tz: a day's start is that day at 00:00Z; the upper bound is the
  // start of the NEXT day (half-open) so the whole end day is included.
  describe('UTC journal tz', () => {
    it('YTD lower-bounds at the start of Jan 1 (UTC)', () => {
      expect(presetToDateRange(v('ytd'), now, 'UTC')).toEqual({
        dateFrom: '2026-01-01T00:00:00.000Z',
      });
    });

    it('rolling windows lower-bound N days back from today', () => {
      expect(presetToDateRange(v('7d'), now, 'UTC')).toEqual({
        dateFrom: '2026-06-08T00:00:00.000Z',
      });
      expect(presetToDateRange(v('30d'), now, 'UTC')).toEqual({
        dateFrom: '2026-05-16T00:00:00.000Z',
      });
      expect(presetToDateRange(v('1y'), now, 'UTC')).toEqual({
        dateFrom: '2025-06-15T00:00:00.000Z',
      });
    });

    it('custom range is half-open: dateTo is the start of the day AFTER the end day', () => {
      expect(
        presetToDateRange(v('custom', '2026-03-01', '2026-03-31'), now, 'UTC'),
      ).toEqual({
        dateFrom: '2026-03-01T00:00:00.000Z',
        dateTo: '2026-04-01T00:00:00.000Z',
      });
    });

    it('custom drops an empty bound', () => {
      expect(
        presetToDateRange(v('custom', '2026-03-01', ''), now, 'UTC'),
      ).toEqual({ dateFrom: '2026-03-01T00:00:00.000Z', dateTo: undefined });
    });
  });

  // Asia/Hong_Kong = UTC+8, no DST. A journal-tz day's start is 16:00Z the
  // previous calendar day — this is the case the old UTC-day bounds got wrong.
  describe('Asia/Hong_Kong (+08:00) journal tz', () => {
    it('YTD anchors to HK Jan 1 00:00 = prior-year Dec 31 16:00Z', () => {
      expect(presetToDateRange(v('ytd'), now, 'Asia/Hong_Kong')).toEqual({
        dateFrom: '2025-12-31T16:00:00.000Z',
      });
    });

    it('rolling 7d uses HK "today" (2026-06-15) minus 7 days, at HK midnight', () => {
      expect(presetToDateRange(v('7d'), now, 'Asia/Hong_Kong')).toEqual({
        dateFrom: '2026-06-07T16:00:00.000Z',
      });
    });

    it('custom range bounds are HK-midnight instants, half-open', () => {
      expect(
        presetToDateRange(
          v('custom', '2026-03-01', '2026-03-31'),
          now,
          'Asia/Hong_Kong',
        ),
      ).toEqual({
        // HK Mar 1 00:00 = Feb 28 16:00Z
        dateFrom: '2026-02-28T16:00:00.000Z',
        // exclusive: HK Apr 1 00:00 = Mar 31 16:00Z (whole HK Mar 31 included)
        dateTo: '2026-03-31T16:00:00.000Z',
      });
    });
  });
});
