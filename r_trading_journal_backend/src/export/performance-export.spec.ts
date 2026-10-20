import { buildPerformanceSeries, withLiveTerminal } from '@rtj/shared';
import { Decimal, serializeDecimal } from '../common/decimal';
import { buildPerformanceExportRows } from './performance-export';

const pt = (date: string, nav: string, pnl: string) => ({
  date,
  nav: new Decimal(nav),
  pnl: new Decimal(pnl),
});
const TODAY = '2026-10-20';
const live = (nav: string) => ({
  nav: new Decimal(nav),
  fxRatesStale: false,
  fxRatesAsOf: null,
});
const win = (from: string, to: string) => ({ from, to });

describe('buildPerformanceExportRows', () => {
  it('measures from the first row when the window starts with value', () => {
    const { anchorDate, rows } = buildPerformanceExportRows(
      [pt('2026-10-01', '100', '0'), pt('2026-10-02', '110', '10')],
      win('2026-10-01', '2026-10-02'),
      TODAY,
      null,
    );
    expect(anchorDate).toBe('2026-10-01');
    expect(rows).toEqual([
      {
        date: '2026-10-01',
        nav: '100',
        pnl: '0',
        twrrReturn: '0',
        dayComplete: true,
      },
      {
        date: '2026-10-02',
        nav: '110',
        pnl: '10',
        twrrReturn: '0.1',
        dayComplete: true,
      },
    ]);
  });

  it('starts at the close BEFORE inception, so the first day keeps its P&L', () => {
    // 29–30 Sep: nothing yet (NAV 0). 1 Oct: deposit 100 and a gain of 5.
    const { anchorDate, rows } = buildPerformanceExportRows(
      [
        pt('2026-09-29', '0', '0'),
        pt('2026-09-30', '0', '0'),
        pt('2026-10-01', '105', '5'),
      ],
      win('2026-09-29', '2026-10-01'),
      TODAY,
      null,
    );
    expect(anchorDate).toBe('2026-09-30');
    // The no-value days are not gaps: they get no row.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: '2026-10-01', pnl: '5' });
  });

  it('keeps a gap day as a row with empty values, never 0', () => {
    const { rows } = buildPerformanceExportRows(
      [pt('2026-10-01', '100', '0'), pt('2026-10-03', '120', '20')],
      win('2026-10-01', '2026-10-03'),
      TODAY,
      null,
    );
    expect(rows.map((r) => r.date)).toEqual([
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
    ]);
    expect(rows[1]).toEqual({
      date: '2026-10-02',
      nav: null,
      pnl: null,
      twrrReturn: null,
      dayComplete: true,
    });
    // The line links across the gap, as on the chart.
    expect(rows[2].twrrReturn).toBe('0.2');
  });

  it('writes gap rows at the start and the end of the window too', () => {
    // The asked-for start (30 Sep) and the last days (incl. today) have no data.
    const { anchorDate, rows, today } = buildPerformanceExportRows(
      [pt('2026-10-18', '100', '0'), pt('2026-10-19', '101', '1')],
      win('2026-10-17', TODAY),
      TODAY,
      live('105'),
    );
    expect(rows.map((r) => [r.date, r.nav, r.dayComplete])).toEqual([
      ['2026-10-17', null, true],
      ['2026-10-18', '100', true],
      ['2026-10-19', '101', true],
      [TODAY, null, false],
    ]);
    expect(anchorDate).toBe('2026-10-18');
    // Today has no valued row, so there is nothing to describe.
    expect(today).toBeNull();
  });

  it("replaces today's stored row with the live NAV, like the chart", () => {
    const { rows, today } = buildPerformanceExportRows(
      [pt('2026-10-19', '100', '0'), pt(TODAY, '100', '0')],
      win('2026-10-19', TODAY),
      TODAY,
      {
        nav: new Decimal('103'),
        fxRatesStale: true,
        fxRatesAsOf: '2026-10-20T01:00:00.000Z',
      },
    );
    expect(rows[1]).toEqual({
      date: TODAY,
      nav: '103',
      pnl: '3',
      twrrReturn: '0.03',
      dayComplete: false,
    });
    expect(today).toEqual({
      valuation: 'live',
      fxRatesStale: true,
      fxRatesAsOf: '2026-10-20T01:00:00.000Z',
    });
  });

  it('keeps the stored today row when there is no live NAV', () => {
    const { rows, today } = buildPerformanceExportRows(
      [pt('2026-10-19', '100', '0'), pt(TODAY, '101', '1')],
      win('2026-10-19', TODAY),
      TODAY,
      null,
    );
    expect(rows[1]).toMatchObject({ nav: '101', dayComplete: false });
    expect(today).toEqual({
      valuation: 'lastClose',
      fxRatesStale: null,
      fxRatesAsOf: null,
    });
  });

  it('restarts the return at 0 after NAV falls to zero, as the chart does', () => {
    const { rows } = buildPerformanceExportRows(
      [
        pt('2026-10-01', '100', '0'),
        pt('2026-10-02', '0', '-100'),
        pt('2026-10-03', '50', '-100'),
        pt('2026-10-04', '55', '-95'),
      ],
      win('2026-10-01', '2026-10-04'),
      TODAY,
      null,
    );
    expect(rows.map((r) => r.twrrReturn)).toEqual(['0', '-1', '0', '0.1']);
    // P&L stays measured from the starting point.
    expect(rows[3].pnl).toBe('-95');
  });

  it('writes gap rows even when no day in the window has data', () => {
    const { anchorDate, rows, today } = buildPerformanceExportRows(
      [],
      win('2026-10-19', TODAY),
      TODAY,
      live('105'),
    );
    expect(rows).toEqual([
      {
        date: '2026-10-19',
        nav: null,
        pnl: null,
        twrrReturn: null,
        dayComplete: true,
      },
      {
        date: TODAY,
        nav: null,
        pnl: null,
        twrrReturn: null,
        dayComplete: false,
      },
    ]);
    expect(anchorDate).toBeNull();
    expect(today).toBeNull();
  });

  it('returns nothing for a portfolio with no value yet', () => {
    expect(
      buildPerformanceExportRows(
        [pt('2026-10-01', '0', '0')],
        win('2026-10-01', '2026-10-01'),
        TODAY,
        null,
      ),
    ).toEqual({ anchorDate: null, rows: [], today: null });
  });
});

// The dashboard chart's own composition (PerformanceChartCard.tsx): wire
// strings parsed into Decimals, `withLiveTerminal`, then
// `buildPerformanceSeries` — here for a YTD window anchored at 31 Dec with
// pre-inception rows and a live today. The export must give the same values.
describe('buildPerformanceExportRows — same numbers as the chart', () => {
  const wire = [
    { date: '2025-12-31', nav: '0', pnl: '0' },
    { date: '2026-01-01', nav: '1000', pnl: '0' },
    { date: '2026-01-02', nav: '1012.3456', pnl: '12.3456' },
    { date: '2026-01-03', nav: '2030', pnl: '30' },
    { date: '2026-01-04', nav: '2030', pnl: '30' },
  ];
  const today = '2026-01-04';
  const parse = () =>
    wire.map((p) => ({
      date: p.date,
      nav: new Decimal(p.nav),
      pnl: new Decimal(p.pnl),
    }));

  it('matches row for row', () => {
    const liveNav = new Decimal('2041.5');
    const chart = buildPerformanceSeries(
      withLiveTerminal(parse(), today, liveNav),
      [],
    );
    const { rows } = buildPerformanceExportRows(
      parse(),
      win('2025-12-31', today),
      today,
      { nav: liveNav, fxRatesStale: false, fxRatesAsOf: null },
    );
    expect(rows.map((r) => [r.date, r.nav, r.pnl, r.twrrReturn])).toEqual(
      chart.map((r) => [
        r.date,
        serializeDecimal(r.nav),
        serializeDecimal(r.windowPnl),
        serializeDecimal(r.portfolioPct),
      ]),
    );
  });
});
