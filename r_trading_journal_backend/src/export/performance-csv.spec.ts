import type { ExportPerformanceResponseDto } from './dto';
import { buildPerformanceCsv } from './performance-csv';

const base: ExportPerformanceResponseDto = {
  currency: 'USD',
  timezone: 'UTC',
  method: 'TWRR',
  from: '2026-10-17',
  to: '2026-10-20',
  anchorDate: '2026-10-17',
  generatedAt: '2026-10-20T08:00:00.000Z',
  today: {
    valuation: 'live',
    fxRatesStale: false,
    fxRatesAsOf: '2026-10-20T07:55:00.000Z',
  },
  data: [
    {
      date: '2026-10-17',
      nav: '100',
      pnl: '0',
      twrrReturn: '0',
      dayComplete: true,
    },
    {
      date: '2026-10-18',
      nav: null,
      pnl: null,
      twrrReturn: null,
      dayComplete: true,
    },
    {
      date: '2026-10-19',
      nav: '-5',
      pnl: '-105',
      twrrReturn: '-1',
      dayComplete: true,
    },
    {
      date: '2026-10-20',
      nav: '103',
      pnl: '3',
      twrrReturn: '0.03',
      dayComplete: false,
    },
  ],
};

const lines = (body: string) => body.replace(/^\uFEFF/, '').split('\r\n');

describe('buildPerformanceCsv', () => {
  it('writes the columns, the numbers as they are, and empty gap cells', () => {
    const rows = lines(buildPerformanceCsv(base, 'en', '20261020').body);
    expect(rows[0]).toBe('date,nav,pnl,twrrReturn,currency,timezone,remarks');
    expect(rows[2]).toBe(
      '2026-10-18,,,,USD,UTC,No data for this day (a price or FX rate is missing).',
    );
    // A negative number stays a number (no formula escaping on decimals).
    expect(rows[3]).toBe('2026-10-19,-5,-105,-1,USD,UTC,');
  });

  it('says where the measurement starts on the first row', () => {
    const own = lines(buildPerformanceCsv(base, 'en', '20261020').body);
    expect(own[1]).toContain(
      "Starting point: P&L and return are measured from this day's close.",
    );
    const before = lines(
      buildPerformanceCsv(
        { ...base, anchorDate: '2026-10-16' },
        'en',
        '20261020',
      ).body,
    );
    expect(before[1]).toContain(
      'P&L and return are measured from the close of 2026-10-16.',
    );
  });

  it('states the starting point on the first row with values, after a gap', () => {
    const rows = lines(
      buildPerformanceCsv(
        { ...base, data: [base.data[1], ...base.data] },
        'en',
        '20261020',
      ).body,
    );
    expect(rows[1]).not.toContain('Starting point');
    expect(rows[2]).toContain('Starting point');
  });

  it("marks today's row as not complete, and says how it was valued", () => {
    const live = lines(buildPerformanceCsv(base, 'en', '20261020').body);
    expect(live[4]).toContain(
      'measured with live prices at the time of export (2026-10-20T08:00:00.000Z).',
    );

    const stale = lines(
      buildPerformanceCsv(
        {
          ...base,
          today: { ...base.today!, fxRatesStale: true },
        },
        'en',
        '20261020',
      ).body,
    );
    expect(stale[4]).toContain(
      'FX rates from 2026-10-20T07:55:00.000Z are used',
    );

    const lastClose = lines(
      buildPerformanceCsv(
        {
          ...base,
          today: {
            valuation: 'lastClose',
            fxRatesStale: null,
            fxRatesAsOf: null,
          },
        },
        'en',
        '20261020',
      ).body,
    );
    expect(lastClose[4]).toContain('the last closing prices are used');
  });

  it("writes the remarks in the user's language", () => {
    const rows = lines(buildPerformanceCsv(base, 'zh-TW', '20261020').body);
    expect(rows[1]).toContain('起點');
    expect(rows[4]).toContain('今日尚未完結');
  });

  it('names the file with the app prefix', () => {
    expect(buildPerformanceCsv(base, 'en', '20261020').filename).toBe(
      'r_trading_journal_performance_history_20261020.csv',
    );
  });
});
