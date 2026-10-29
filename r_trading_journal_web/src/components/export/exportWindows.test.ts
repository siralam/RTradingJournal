import { describe, expect, it } from 'vitest';
import type { DateRangeValue } from '../ds';
import {
  performanceExportWindow,
  transactionsExportWindow,
} from './exportWindows';

const preset = (p: DateRangeValue['preset']): DateRangeValue => ({
  preset: p,
  custom: { from: '', to: '' },
});
const custom = (from: string, to: string): DateRangeValue => ({
  preset: 'custom',
  custom: { from, to },
});

// 20:00 UTC on 31 Dec 2026 is already 1 Jan 2027 in Hong Kong.
const NEW_YEAR_EVE_UTC = new Date('2026-12-31T20:00:00.000Z');
const NOW = new Date('2026-10-26T09:00:00.000Z');

describe('transactionsExportWindow', () => {
  it('sends no bounds for All time', () => {
    expect(transactionsExportWindow(preset('all'), NOW, 'UTC')).toEqual({
      ok: true,
      window: { from: null, to: null },
    });
  });

  it("starts YTD on 1 Jan of the JOURNAL time zone's year", () => {
    expect(
      transactionsExportWindow(preset('ytd'), NEW_YEAR_EVE_UTC, 'UTC'),
    ).toEqual({ ok: true, window: { from: '2026-01-01', to: null } });
    expect(
      transactionsExportWindow(
        preset('ytd'),
        NEW_YEAR_EVE_UTC,
        'Asia/Hong_Kong',
      ),
    ).toEqual({ ok: true, window: { from: '2027-01-01', to: null } });
  });

  it('starts Last 12M on the same day one year ago, in the journal time zone', () => {
    expect(
      transactionsExportWindow(
        preset('1y'),
        NEW_YEAR_EVE_UTC,
        'Asia/Hong_Kong',
      ),
    ).toEqual({ ok: true, window: { from: '2026-01-01', to: null } });
    // 29 Feb has no twin in a normal year: it rolls over to 1 Mar.
    expect(
      transactionsExportWindow(
        preset('1y'),
        new Date('2028-02-29T12:00:00.000Z'),
        'UTC',
      ),
    ).toEqual({ ok: true, window: { from: '2027-03-01', to: null } });
  });

  it('sends a custom range as picked, also when it is in the future', () => {
    expect(
      transactionsExportWindow(custom('2026-03-01', '2027-03-31'), NOW, 'UTC'),
    ).toEqual({ ok: true, window: { from: '2026-03-01', to: '2027-03-31' } });
  });

  it('is incomplete while a custom day is missing', () => {
    expect(
      transactionsExportWindow(custom('2026-03-01', ''), NOW, 'UTC'),
    ).toEqual({ ok: false, problem: 'incomplete' });
  });
});

describe('performanceExportWindow', () => {
  it('leaves both bounds to the server for All time', () => {
    expect(performanceExportWindow(preset('all'), NOW)).toEqual({
      ok: true,
      window: { from: null, to: null },
    });
  });

  it('starts YTD at the close of the prior-year 31 Dec (UTC), like the chart', () => {
    expect(performanceExportWindow(preset('ytd'), NOW)).toEqual({
      ok: true,
      window: { from: '2025-12-31', to: null },
    });
    // UTC decides, not the user's zone: still 2026 in UTC.
    expect(performanceExportWindow(preset('ytd'), NEW_YEAR_EVE_UTC)).toEqual({
      ok: true,
      window: { from: '2025-12-31', to: null },
    });
  });

  it('starts Last 12M at the close one year ago, like the chart 1Y', () => {
    expect(performanceExportWindow(preset('1y'), NOW)).toEqual({
      ok: true,
      window: { from: '2025-10-26', to: null },
    });
  });

  it('keeps a past custom end, and leaves out an end of today or later', () => {
    expect(
      performanceExportWindow(custom('2026-03-01', '2026-03-31'), NOW),
    ).toEqual({ ok: true, window: { from: '2026-03-01', to: '2026-03-31' } });
    expect(
      performanceExportWindow(custom('2026-03-01', '2026-10-26'), NOW),
    ).toEqual({ ok: true, window: { from: '2026-03-01', to: null } });
    expect(
      performanceExportWindow(custom('2026-03-01', '2027-01-31'), NOW),
    ).toEqual({ ok: true, window: { from: '2026-03-01', to: null } });
  });

  it('refuses a custom range that starts after today (UTC)', () => {
    expect(
      performanceExportWindow(custom('2026-10-27', '2026-11-30'), NOW),
    ).toEqual({ ok: false, problem: 'startsInFuture' });
    // A start of today is fine: it measures from today's close onward.
    expect(
      performanceExportWindow(custom('2026-10-26', '2026-10-26'), NOW),
    ).toEqual({ ok: true, window: { from: '2026-10-26', to: null } });
  });

  it('is incomplete while a custom day is missing', () => {
    expect(performanceExportWindow(custom('', '2026-03-31'), NOW)).toEqual({
      ok: false,
      problem: 'incomplete',
    });
  });
});
