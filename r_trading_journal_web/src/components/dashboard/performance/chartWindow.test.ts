import { describe, it, expect } from 'vitest';
import {
  resolveChartWindow,
  shiftDay,
  todayUtcDay,
  BENCHMARK_BASELINE_BUFFER_DAYS,
} from './chartWindow';

// Fixed "now": 2026-06-11T14:30:00Z.
const NOW = new Date('2026-06-11T14:30:00.000Z');

describe('resolveChartWindow', () => {
  it('resolves each preset against UTC today', () => {
    expect(resolveChartWindow('7D', { now: NOW })).toEqual({
      from: '2026-06-04',
      to: '2026-06-11',
    });
    expect(resolveChartWindow('1M', { now: NOW })).toEqual({
      from: '2026-05-11',
      to: '2026-06-11',
    });
    expect(resolveChartWindow('3M', { now: NOW })).toEqual({
      from: '2026-03-11',
      to: '2026-06-11',
    });
    expect(resolveChartWindow('6M', { now: NOW })).toEqual({
      from: '2025-12-11',
      to: '2026-06-11',
    });
    expect(resolveChartWindow('1Y', { now: NOW })).toEqual({
      from: '2025-06-11',
      to: '2026-06-11',
    });
  });

  it('anchors YTD at the prior-year 31 Dec close of the SERVER year (ADR-01 baseline)', () => {
    // Same baseline as the ytdPnl / ytdReturn(Twr) KPIs — anchoring at 1 Jan
    // would absorb 1 Jan's own P&L into the baseline and break reconciliation.
    expect(resolveChartWindow('YTD', { now: NOW, currentYear: 2026 })).toEqual({
      from: '2025-12-31',
      to: '2026-06-11',
    });
    // Server still in the old year (clock skew around 1 Jan) wins.
    expect(resolveChartWindow('YTD', { now: NOW, currentYear: 2025 })).toEqual({
      from: '2024-12-31',
      to: '2026-06-11',
    });
  });

  it('uses UTC (not local) for today — east-of-Greenwich evenings must not produce a future `to`', () => {
    // 23:30 HKT on 12 Jun is 15:30 UTC on 12 Jun; 03:30 HKT on 12 Jun is
    // 19:30 UTC on 11 JUN — `to` must be the UTC day.
    expect(todayUtcDay(new Date('2026-06-11T19:30:00.000Z'))).toBe(
      '2026-06-11',
    );
  });

  it('passes a custom range through, clamping a future end to today', () => {
    expect(
      resolveChartWindow('CUSTOM', {
        now: NOW,
        customFrom: '2026-02-01',
        customTo: '2026-03-01',
      }),
    ).toEqual({ from: '2026-02-01', to: '2026-03-01' });
    expect(
      resolveChartWindow('CUSTOM', {
        now: NOW,
        customFrom: '2026-02-01',
        customTo: '2026-12-31',
      }),
    ).toEqual({ from: '2026-02-01', to: '2026-06-11' });
  });

  it('month presets keep native end-of-month rollover (spec parity)', () => {
    // 31 Mar − 1 month has no 31 Feb → rolls to 3 Mar, exactly like the
    // design spec's setUTCMonth math.
    expect(
      resolveChartWindow('1M', { now: new Date('2026-03-31T12:00:00Z') }),
    ).toEqual({ from: '2026-03-03', to: '2026-03-31' });
  });
});

describe('shiftDay', () => {
  it('steps UTC days across month boundaries', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('2026-01-01', -BENCHMARK_BASELINE_BUFFER_DAYS)).toBe(
      '2025-12-25',
    );
  });
});
