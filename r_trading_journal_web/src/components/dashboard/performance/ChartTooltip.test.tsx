import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { Decimal } from '../../../utils/decimal';
import type { PerformanceChartRow } from './performanceSeries';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string) => k,
    i18n: { language: 'en' },
  }),
}));

import { ChartTooltip } from './ChartTooltip';

const D = (v: string | number) => new Decimal(v);

const row: PerformanceChartRow = {
  date: '2026-03-04',
  nav: D('125430.5'),
  windowPnl: D('4321'),
  portfolioPct: D('0.05'),
  benchmarkPct: { SPY: D('0.02'), ETH: null },
};

function renderTip(benchmarks: string[]) {
  return render(
    <ChartTooltip
      active
      payload={[{ payload: { row } }]}
      benchmarks={benchmarks}
      currency="USD"
    />,
  );
}

describe('ChartTooltip', () => {
  it('renders NAV, flow-correct window P&L, and the window return', () => {
    const { container } = renderTip([]);
    expect(container.querySelector('.pc-tip-nav')?.textContent).toBe(
      '$125,430.50',
    );
    const values = [...container.querySelectorAll('.pc-tip-row-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual(['+$4,321.00', '+5.00%']);
  });

  it('shows each benchmark % with the spread vs the portfolio', () => {
    const { container } = renderTip(['SPY']);
    expect(container.querySelector('.pc-tip-bm-pct')?.textContent).toBe(
      '+2.00%',
    );
    // Spread = portfolio 5% − SPY 2% = +3.00%.
    expect(container.querySelector('.pc-tip-bm-spread')?.textContent).toBe(
      '+3.00% dashboard.vsYou',
    );
  });

  it("renders '--' (never a fabricated 0%) for a benchmark with no data yet", () => {
    const { container } = renderTip(['ETH']);
    expect(container.querySelector('.pc-tip-bm-pct')?.textContent).toBe('--');
    expect(container.querySelector('.pc-tip-bm-spread')?.textContent).toBe(
      '--',
    );
  });

  it('renders nothing when inactive or without a row', () => {
    const { container } = render(
      <ChartTooltip
        active={false}
        payload={[]}
        benchmarks={[]}
        currency="USD"
      />,
    );
    expect(container.firstChild).toBeNull();
  });
});
