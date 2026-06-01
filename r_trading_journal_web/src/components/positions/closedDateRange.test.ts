import { describe, it, expect } from 'vitest';
import type { DateRangeValue } from '../ds';
import { presetToDateRange } from './closedDateRange';

const now = new Date('2026-06-15T12:00:00.000Z');
const v = (
  preset: DateRangeValue['preset'],
  from = '',
  to = '',
): DateRangeValue => ({ preset, custom: { from, to } });

describe('presetToDateRange', () => {
  it("'all' has no bounds", () => {
    expect(presetToDateRange(v('all'), now)).toEqual({});
  });

  it('YTD lower-bounds at Jan 1 of the UTC year', () => {
    expect(presetToDateRange(v('ytd'), now)).toEqual({
      dateFrom: '2026-01-01',
    });
  });

  it('rolling windows lower-bound N back from now (UTC)', () => {
    expect(presetToDateRange(v('7d'), now)).toEqual({ dateFrom: '2026-06-08' });
    expect(presetToDateRange(v('30d'), now)).toEqual({
      dateFrom: '2026-05-16',
    });
    expect(presetToDateRange(v('1y'), now)).toEqual({ dateFrom: '2025-06-15' });
  });

  it('custom passes through from/to, dropping empties', () => {
    expect(
      presetToDateRange(v('custom', '2026-03-01', '2026-03-31'), now),
    ).toEqual({ dateFrom: '2026-03-01', dateTo: '2026-03-31' });
    expect(presetToDateRange(v('custom', '2026-03-01', ''), now)).toEqual({
      dateFrom: '2026-03-01',
      dateTo: undefined,
    });
  });
});
