import { describe, it, expect, vi } from 'vitest';
import { queryKeys } from '../../../hooks/queryKeys';
import {
  resolveChartWindow,
  shiftDay,
  todayUtcDay,
} from '../../dashboard/performance/chartWindow';
import { createSampleQueryClient } from './sampleQueryClient';
import {
  sampleBenchmarkHistory,
  sampleDashboardAnswer,
  sampleMetrics,
  sampleNavHistory,
  sampleTooltipDay,
} from './sampleDashboard';

const oneYear = () => resolveChartWindow('1Y');

/** Growth from the first to the last value, e.g. 1.25 = +25%. */
const growth = (values: { toNumber(): number }[]) =>
  values[values.length - 1].toNumber() / values[0].toNumber();

describe('sample dashboard data', () => {
  it('ends the NAV line on the NAV shown in the cards', () => {
    const { from, to } = oneYear();
    const points = sampleNavHistory(from, to).data;
    expect(points[points.length - 1].date).toBe(todayUtcDay());
    expect(points[points.length - 1].nav.eq(sampleMetrics().nav)).toBe(true);
  });

  it('keeps P&L equal to NAV minus the money put in (no flows)', () => {
    const { from, to } = oneYear();
    const points = sampleNavHistory(from, to).data;
    const last = points[points.length - 1];
    expect(last.pnl.eq(sampleMetrics().totalPnl)).toBe(true);
    const first = points[0];
    expect(first.nav.minus(first.pnl).eq(last.nav.minus(last.pnl))).toBe(true);
  });

  it('grows each line by about its one-year target', () => {
    const { from, to } = oneYear();
    const nav = sampleNavHistory(from, to).data.map((p) => p.nav);
    expect(growth(nav)).toBeCloseTo(1.3847, 2);
    const [spy, qqq] = sampleBenchmarkHistory(['SPY', 'QQQ'], from, to);
    // The first weekday of the window may be a day or two after `from`.
    expect(growth(spy.points.map((p) => p.close))).toBeCloseTo(1.17, 1);
    expect(growth(qqq.points.map((p) => p.close))).toBeCloseTo(1.22, 1);
  });

  it('has no benchmark prices at weekends, and one NAV point every day', () => {
    const { from, to } = oneYear();
    const [spy] = sampleBenchmarkHistory(['SPY'], from, to);
    for (const { date } of spy.points) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      expect(weekday === 0 || weekday === 6).toBe(false);
    }
    const nav = sampleNavHistory(from, to).data;
    expect(nav[0].date).toBe(from);
    expect(nav).toHaveLength(
      Math.round(
        (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
          86_400_000,
      ) + 1,
    );
  });

  it('shows the tooltip on a weekday in the chart, with every line priced', () => {
    const day = sampleTooltipDay();
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    expect(weekday).not.toBe(0);
    expect(weekday).not.toBe(6);
    expect(day >= shiftDay(todayUtcDay(), -47)).toBe(true);
    expect(day <= shiftDay(todayUtcDay(), -45)).toBe(true);
    const { from, to } = oneYear();
    expect(sampleNavHistory(from, to).data.some((p) => p.date === day)).toBe(
      true,
    );
    for (const series of sampleBenchmarkHistory(['SPY', 'QQQ'], from, to)) {
      expect(series.points.some((p) => p.date === day)).toBe(true);
    }
  });

  it('draws the same lines on every visit', () => {
    const { from, to } = oneYear();
    const a = sampleNavHistory(from, to).data.map((p) => p.nav.toString());
    const b = sampleNavHistory(from, to).data.map((p) => p.nav.toString());
    expect(a).toEqual(b);
  });
});

describe('the dashboard sample query client', () => {
  // Stands in for a hook's real fetch function (which would call the API).
  const realFetch = vi.fn(() => Promise.reject(new Error('reached the API')));

  it('answers the chart queries for any window without fetching', async () => {
    realFetch.mockClear();
    const client = createSampleQueryClient(sampleDashboardAnswer);
    // Not the window the chart asks for by default.
    const from = shiftDay(todayUtcDay(), -30);
    const to = todayUtcDay();
    const nav = await client.fetchQuery({
      queryKey: queryKeys.portfolio.navHistory({ from, to }),
      queryFn: realFetch,
    });
    expect(nav).toEqual(sampleNavHistory(from, to));
    const bench = await client.fetchQuery({
      queryKey: queryKeys.benchmarkHistory.byWindow({
        symbols: ['QQQ', 'SPY'],
        from,
        to,
      }),
      queryFn: realFetch,
    });
    expect(bench).toEqual(sampleBenchmarkHistory(['QQQ', 'SPY'], from, to));
    const tags = await client.fetchQuery({
      queryKey: queryKeys.tags.all,
      queryFn: realFetch,
    });
    expect(tags).toEqual([]);
    expect(realFetch).not.toHaveBeenCalled();
  });

  it('fails a query it does not know, without calling its fetch', async () => {
    realFetch.mockClear();
    const client = createSampleQueryClient(sampleDashboardAnswer);
    await expect(
      client.fetchQuery({
        queryKey: queryKeys.portfolio.metrics,
        queryFn: realFetch,
      }),
    ).rejects.toThrow('No sample data for query');
    // The same for a known query whose key gained a new part.
    const { from, to } = oneYear();
    await expect(
      client.fetchQuery({
        queryKey: [...queryKeys.portfolio.navHistory({ from, to }), 'extra'],
        queryFn: realFetch,
      }),
    ).rejects.toThrow('No sample data for query');
    expect(realFetch).not.toHaveBeenCalled();
  });
});
