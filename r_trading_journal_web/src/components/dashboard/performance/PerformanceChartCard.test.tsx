import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Decimal } from '../../../utils/decimal';
import type {
  BasketHistory,
  NavHistory,
  BenchmarkHistorySeries,
} from '../../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts && 'symbol' in opts ? `${k} ${String(opts.symbol)}` : k,
    i18n: { language: 'en' },
  }),
}));

const navHistoryResult: {
  data: NavHistory | undefined;
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
} = { data: undefined, isPending: false, isError: false, isFetching: false };
const basketHistoryResult: {
  data: BasketHistory | undefined;
  isPending: boolean;
  isError: boolean;
  isFetching: boolean;
} = { data: undefined, isPending: false, isError: false, isFetching: false };
const benchHistoryResult: { data: BenchmarkHistorySeries[] | undefined } = {
  data: undefined,
};
type TagLite = { id: string; name: string; color: string; createdAt: string };
const tagsResult: { data: TagLite[] | undefined } = { data: [] };
const useNavHistoryMock = vi.fn(
  (_from: string, _to: string) => navHistoryResult,
);
const useBasketHistoryMock = vi.fn(
  (_from: string, _to: string, _tag: string | null) => basketHistoryResult,
);
const useBenchmarkHistoryMock = vi.fn(
  (_symbols: readonly string[], _from: string, _to: string) =>
    benchHistoryResult,
);

vi.mock('../../../hooks', () => ({
  useNavHistory: (from: string, to: string) => useNavHistoryMock(from, to),
  useBasketHistory: (from: string, to: string, tag: string | null) =>
    useBasketHistoryMock(from, to, tag),
  useBenchmarkHistory: (symbols: readonly string[], from: string, to: string) =>
    useBenchmarkHistoryMock(symbols, from, to),
  useTags: () => tagsResult,
}));

import { PerformanceChartCard } from './PerformanceChartCard';
import { MaskingProvider } from '../../../masking-context';

const D = (v: string | number) => new Decimal(v);

const navPoint = (date: string, nav: number, pnl: number) => ({
  date,
  nav: D(nav),
  pnl: D(pnl),
});

const basketPoint = (
  date: string,
  nav: number,
  pnl: number,
  opened: number,
) => ({ date, nav: D(nav), pnl: D(pnl), openedExposureToDate: D(opened) });

function setNavData(points: ReturnType<typeof navPoint>[], pending = []) {
  navHistoryResult.data = { data: points, pending };
  navHistoryResult.isPending = false;
  navHistoryResult.isError = false;
}

function renderCard(liveNav: Decimal | null = null) {
  // MaskingProvider: the embedded ChartTooltip calls useMasking(). jsdom never
  // activates the tooltip today, but a test that forces it active must not
  // crash on a missing provider.
  return render(
    <MaskingProvider>
      <PerformanceChartCard
        currentYear={2026}
        inceptionDate="2024-03-12"
        currency="USD"
        liveNav={liveNav}
      />
    </MaskingProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  navHistoryResult.data = undefined;
  navHistoryResult.isPending = false;
  navHistoryResult.isError = false;
  navHistoryResult.isFetching = false;
  basketHistoryResult.data = undefined;
  basketHistoryResult.isPending = false;
  basketHistoryResult.isError = false;
  basketHistoryResult.isFetching = false;
  benchHistoryResult.data = undefined;
  tagsResult.data = [];
  useNavHistoryMock.mockClear();
  useBasketHistoryMock.mockClear();
  useBenchmarkHistoryMock.mockClear();
});

describe('PerformanceChartCard', () => {
  it('renders the empty state when there are fewer than 2 chartable days', () => {
    setNavData([navPoint('2026-01-02', 1000, 0)]);
    renderCard();
    expect(screen.getByText('dashboard.chartEmpty')).toBeInTheDocument();
  });

  it('surfaces the pending-backfill note in the empty state', () => {
    navHistoryResult.data = {
      data: [],
      pending: [{ key: 'TSLA', since: '2026-06-11T00:00:00Z' }],
    };
    renderCard();
    expect(screen.getByText('dashboard.chartPending')).toBeInTheDocument();
  });

  it('does not crash when a tooltip day is pinned before the chart has a size', () => {
    // jsdom has no layout, so the chart never gets a size: exactly the case
    // where Recharts would throw if the pin were passed on.
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    render(
      <MaskingProvider>
        <PerformanceChartCard
          currentYear={2026}
          inceptionDate="2024-03-12"
          currency="USD"
          liveNav={null}
          pinnedTooltipDate="2026-01-03"
        />
      </MaskingProvider>,
    );
    expect(screen.getByText('dashboard.myPortfolio')).toBeInTheDocument();
  });

  it('renders the error state when the nav-history query fails', () => {
    navHistoryResult.isError = true;
    renderCard();
    expect(screen.getByText('dashboard.chartError')).toBeInTheDocument();
  });

  it('shows the portfolio legend chip with the TWRR period return', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();
    expect(screen.getByText('dashboard.myPortfolio')).toBeInTheDocument();
    expect(screen.getByText('+10.00%')).toBeInTheDocument();
  });

  it("substitutes the live NAV into today's point so the legend % reflects it", () => {
    const today = new Date().toISOString().slice(0, 10);
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      // Stored today row duplicates the prior settled value (the bug case).
      { date: today, nav: D(1000), pnl: D(0) },
    ]);
    renderCard(D(1100));
    // Live terminal 1100 on a 1000 base → +10%, not the stored flat 0%.
    expect(screen.getByText('+10.00%')).toBeInTheDocument();
  });

  it('defaults to YTD anchored on the server year and requests the buffered benchmark window', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();
    const [from, to] = useNavHistoryMock.mock.calls[0];
    // YTD anchors at the prior-year 31 Dec close (prior-day baseline).
    expect(from).toBe('2025-12-31');
    expect(to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const [, benchFrom, benchTo] = useBenchmarkHistoryMock.mock.calls[0];
    expect(benchFrom).toBe('2025-12-24'); // 7-day baseline buffer
    expect(benchTo).toBe(to);
  });

  it('adds a benchmark from the Compare picker and persists it', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    benchHistoryResult.data = [
      {
        symbol: 'SPY',
        points: [
          { date: '2026-01-02', close: D(100) },
          { date: '2026-01-03', close: D(105) },
        ],
      },
    ];
    const { container } = renderCard();

    fireEvent.click(screen.getByText('dashboard.compare'));
    fireEvent.click(screen.getByText('dashboard.bench.SPY'));

    // Legend chip with the benchmark period return appears.
    const legend = within(container.querySelector('.pc-legend') as HTMLElement);
    expect(legend.getByText('SPY')).toBeInTheDocument();
    expect(legend.getByText('+5.00%')).toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem('rp-dash-perf-benchmarks') ?? '[]'),
    ).toEqual(['SPY']);

    // Remove via the legend ×.
    fireEvent.click(screen.getByLabelText('dashboard.removeBenchmark SPY'));
    expect(
      JSON.parse(localStorage.getItem('rp-dash-perf-benchmarks') ?? '[]'),
    ).toEqual([]);
  });

  it('switches the timeframe from the Range dropdown and persists it', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();

    fireEvent.click(screen.getByText('dashboard.range'));
    fireEvent.click(screen.getByText('dashboard.range7d'));

    const stored = JSON.parse(
      localStorage.getItem('rp-dash-perf-range') ?? '{}',
    ) as { timeframe?: string };
    expect(stored.timeframe).toBe('7D');
    // The nav query was re-issued with a 7-day window.
    const calls = useNavHistoryMock.mock.calls;
    const last = calls[calls.length - 1];
    const fromMs = Date.parse(`${last[0]}T00:00:00Z`);
    const toMs = Date.parse(`${last[1]}T00:00:00Z`);
    expect((toMs - fromMs) / 86_400_000).toBe(7);
  });

  it('applies a custom range only when valid, then queries that window', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();

    fireEvent.click(screen.getByText('dashboard.range'));
    const fromInput = screen.getByLabelText('dashboard.customFrom');
    const toInput = screen.getByLabelText('dashboard.customTo');
    const apply = screen.getByText('dashboard.customApply');

    // Reversed span → Apply stays disabled, nothing persisted.
    fireEvent.change(fromInput, { target: { value: '2026-03-01' } });
    fireEvent.change(toInput, { target: { value: '2026-02-01' } });
    expect(apply).toBeDisabled();

    // Before inception (min 2024-03-12) → still invalid.
    fireEvent.change(fromInput, { target: { value: '2024-01-01' } });
    fireEvent.change(toInput, { target: { value: '2026-02-01' } });
    expect(apply).toBeDisabled();

    // Valid span applies, persists, and re-queries.
    fireEvent.change(fromInput, { target: { value: '2026-02-01' } });
    fireEvent.change(toInput, { target: { value: '2026-03-01' } });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);

    const stored = JSON.parse(
      localStorage.getItem('rp-dash-perf-range') ?? '{}',
    ) as { timeframe?: string; customFrom?: string; customTo?: string };
    expect(stored).toMatchObject({
      timeframe: 'CUSTOM',
      customFrom: '2026-02-01',
      customTo: '2026-03-01',
    });
    const calls = useNavHistoryMock.mock.calls;
    expect(calls[calls.length - 1]).toEqual(['2026-02-01', '2026-03-01']);
  });

  it('caps the Compare selection at 3', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();

    fireEvent.click(screen.getByText('dashboard.compare'));
    for (const symbol of ['SPY', 'QQQ', 'IWM']) {
      fireEvent.click(screen.getByText(`dashboard.bench.${symbol}`));
    }
    // The 4th option is disabled.
    const vti = screen
      .getByText('dashboard.bench.VTI')
      .closest('.pc-bm-item') as HTMLElement;
    expect(vti.className).toContain('is-disabled');
    fireEvent.click(vti);
    expect(
      JSON.parse(localStorage.getItem('rp-dash-perf-benchmarks') ?? '[]'),
    ).toEqual(['SPY', 'QQQ', 'IWM']);
  });

  it('selects a tag: ADDS its basket line beside the portfolio line, persists', () => {
    tagsResult.data = [
      { id: 't1', name: 'Growth', color: '#22c55e', createdAt: '2026-01-01' },
    ];
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    basketHistoryResult.data = {
      data: [
        basketPoint('2026-01-02', 100, 0, 100),
        // A 1000 buy on 01-03, the basket loses 22 that day: −22 ÷ 1100.
        basketPoint('2026-01-03', 1078, -22, 1100),
      ],
      pending: [],
    };
    const { container } = renderCard();

    fireEvent.click(screen.getByText('dashboard.byTag'));
    fireEvent.click(screen.getByText('Growth')); // the popover option

    const calls = useBasketHistoryMock.mock.calls;
    expect(calls[calls.length - 1][2]).toBe('t1');
    const legend = within(container.querySelector('.pc-legend') as HTMLElement);
    // Both lines are in the legend, each with its own period return.
    expect(legend.getByText('dashboard.myPortfolio')).toBeInTheDocument();
    expect(legend.getByText('+10.00%')).toBeInTheDocument();
    expect(legend.getByText('Growth')).toBeInTheDocument();
    expect(legend.getByText('-2.00%')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('rp-dash-perf-tag') ?? 'null')).toBe(
      't1',
    );
  });

  it("drops the basket's TODAY row (settled closes cannot value a buy made today)", () => {
    const today = new Date().toISOString().slice(0, 10);
    tagsResult.data = [
      { id: 't1', name: 'Growth', color: '#22c55e', createdAt: '2026-01-01' },
    ];
    localStorage.setItem('rp-dash-perf-tag', JSON.stringify('t1'));
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1000, 0),
      { date: today, nav: D(1000), pnl: D(0) },
    ]);
    basketHistoryResult.data = {
      data: [
        basketPoint('2026-01-02', 1000, 0, 1000),
        basketPoint('2026-01-03', 1050, 50, 1000),
        // Would read as a big loss if kept.
        basketPoint(today, 1500, -500, 2000),
      ],
      pending: [],
    };
    const { container } = renderCard();
    const legend = within(container.querySelector('.pc-legend') as HTMLElement);
    expect(legend.getByText('+5.00%')).toBeInTheDocument();
  });

  it('keeps the portfolio chart when the basket request fails, and says so on the tag chip', () => {
    tagsResult.data = [
      { id: 't1', name: 'Growth', color: '#22c55e', createdAt: '2026-01-01' },
    ];
    localStorage.setItem('rp-dash-perf-tag', JSON.stringify('t1'));
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    basketHistoryResult.isError = true;
    // A failed REFETCH still holds the last good series — it must not be used.
    basketHistoryResult.data = {
      data: [
        basketPoint('2026-01-02', 1000, 0, 1000),
        basketPoint('2026-01-03', 1500, 500, 1000),
      ],
      pending: [],
    };
    renderCard();
    expect(screen.getByText('dashboard.basketUnavailable')).toBeInTheDocument();
    expect(screen.queryByText('+50.00%')).not.toBeInTheDocument();
    expect(screen.getByText('+10.00%')).toBeInTheDocument();
    expect(screen.queryByText('dashboard.chartError')).not.toBeInTheDocument();
  });

  it('shows the basket loading overlay while the basket loads, over the portfolio chart', () => {
    tagsResult.data = [
      { id: 't1', name: 'Growth', color: '#22c55e', createdAt: '2026-01-01' },
    ];
    localStorage.setItem('rp-dash-perf-tag', JSON.stringify('t1'));
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    basketHistoryResult.isPending = true;
    basketHistoryResult.isFetching = true;
    renderCard();
    expect(screen.getByText('dashboard.basketComputing')).toBeInTheDocument();
    expect(screen.getByText('dashboard.myPortfolio')).toBeInTheDocument();
  });

  it('clears the tag via the legend × and keeps the portfolio line', () => {
    tagsResult.data = [
      { id: 't1', name: 'Growth', color: '#22c55e', createdAt: '2026-01-01' },
    ];
    localStorage.setItem('rp-dash-perf-tag', JSON.stringify('t1'));
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    renderCard();

    fireEvent.click(screen.getByLabelText('dashboard.removeTagCompare'));
    expect(
      JSON.parse(localStorage.getItem('rp-dash-perf-tag') ?? 'null'),
    ).toBeNull();
    expect(screen.getByText('dashboard.myPortfolio')).toBeInTheDocument();
    expect(
      screen.queryByLabelText('dashboard.removeTagCompare'),
    ).not.toBeInTheDocument();
    const calls = useBasketHistoryMock.mock.calls;
    expect(calls[calls.length - 1][2]).toBeNull();
  });

  it('overlays a loading state during a refetch (stale chart stays visible)', () => {
    setNavData([
      navPoint('2026-01-02', 1000, 0),
      navPoint('2026-01-03', 1100, 100),
    ]);
    navHistoryResult.isFetching = true;
    renderCard();
    // The chart is still rendered (not the skeleton) AND the overlay shows.
    expect(screen.getByText('dashboard.chartLoading')).toBeInTheDocument();
    expect(screen.getByText('dashboard.myPortfolio')).toBeInTheDocument();
  });
});
