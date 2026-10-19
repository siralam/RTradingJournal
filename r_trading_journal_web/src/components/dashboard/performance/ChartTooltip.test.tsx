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
import { MaskingProvider } from '../../../masking-context';

const D = (v: string | number) => new Decimal(v);

const row: PerformanceChartRow = {
  date: '2026-03-04',
  nav: D('125430.5'),
  windowPnl: D('4321'),
  dayPnl: D('-150'),
  dayPct: D('-0.0012'),
  portfolioPct: D('0.05'),
  benchmarkPct: { SPY: D('0.02'), QQQ: D('0.0913'), ETH: null },
  basket: null,
};

function renderTip(
  benchmarks: string[],
  overrides?: Partial<typeof row>,
  basket: { name: string; color: string } | null = null,
) {
  return render(
    <MaskingProvider>
      <ChartTooltip
        active
        payload={[{ payload: { row: { ...row, ...overrides } } }]}
        benchmarks={benchmarks}
        currency="USD"
        basket={basket}
      />
    </MaskingProvider>,
  );
}

describe('ChartTooltip', () => {
  it('renders NAV, flow-correct window P&L, the window return, and the day change', () => {
    const { container } = renderTip([]);
    expect(container.querySelector('.pc-tip-nav')?.textContent).toBe(
      '$125,430.50',
    );
    const values = [...container.querySelectorAll('.pc-tip-row-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual(['+$4,321.00', '+5.00%', '-$150.00 (-0.12%)']);
  });

  it("renders the day change as '--' on the window's first row (no prior fact)", () => {
    const { container } = renderTip([], { dayPnl: null, dayPct: null });
    const values = [...container.querySelectorAll('.pc-tip-row-value')].map(
      (el) => el.textContent,
    );
    expect(values[2]).toBe('--');
  });

  it("renders a genuine flat day as 0, never '--' (0 is data, not absence)", () => {
    const { container } = renderTip([], { dayPnl: D('0'), dayPct: D('0') });
    const values = [...container.querySelectorAll('.pc-tip-row-value')];
    expect(values[2]?.textContent).toBe('$0.00 (0.00%)');
    expect(values[2]?.classList.contains('up')).toBe(false);
    expect(values[2]?.classList.contains('down')).toBe(false);
  });

  it('renders a known day P&L without a % when the base was unmeasurable', () => {
    const { container } = renderTip([], { dayPnl: D('500'), dayPct: null });
    const values = [...container.querySelectorAll('.pc-tip-row-value')].map(
      (el) => el.textContent,
    );
    expect(values[2]).toBe('+$500.00');
  });

  it('shows each benchmark % with the benchmark-minus-you spread, toned by the user outcome', () => {
    const { container } = renderTip(['SPY', 'QQQ']);
    const spreads = [...container.querySelectorAll('.pc-tip-bm-spread')];
    // SPY 2% − portfolio 5% = −3.00% (you are beating it → price-up tone).
    expect(spreads[0]?.textContent).toBe('-3.00% dashboard.vsYou');
    expect(spreads[0]?.classList.contains('up')).toBe(true);
    // QQQ 9.13% − portfolio 5% = +4.13% (you are losing → price-down tone).
    expect(spreads[1]?.textContent).toBe('+4.13% dashboard.vsYou');
    expect(spreads[1]?.classList.contains('down')).toBe(true);
  });

  it("renders '--' (never a fabricated 0%) for a benchmark with no data yet", () => {
    const { container } = renderTip(['ETH']);
    expect(container.querySelector('.pc-tip-bm-pct')?.textContent).toBe('--');
    const spread = container.querySelector('.pc-tip-bm-spread');
    expect(spread?.textContent).toBe('--');
    expect(spread?.classList.contains('up')).toBe(false);
    expect(spread?.classList.contains('down')).toBe(false);
  });

  it('adds the compared tag block (exposure, window P&L, return) under the portfolio', () => {
    const { container } = renderTip(
      [],
      { basket: { nav: D('2000'), windowPnl: D('-50'), pct: D('-0.025') } },
      { name: '短線', color: '#475569' },
    );
    const block = container.querySelector('.pc-tip-basket');
    expect(block).not.toBeNull();
    expect(block?.querySelector('.pc-tip-basket-label')?.textContent).toBe(
      'dashboard.tooltipTagExposure',
    );
    expect(block?.querySelector('.pc-tip-basket-nav')?.textContent).toBe(
      '$2,000.00',
    );
    const values = [...(block?.querySelectorAll('.pc-tip-row-value') ?? [])];
    expect(values.map((el) => el.textContent)).toEqual(['-$50.00', '-2.50%']);
    expect(values[1]?.classList.contains('down')).toBe(true);
    // The portfolio block is unchanged beside it.
    expect(container.querySelector('.pc-tip-nav')?.textContent).toBe(
      '$125,430.50',
    );
  });

  it('omits the tag block on a day the basket has no value', () => {
    const { container } = renderTip(
      [],
      { basket: null },
      {
        name: '短線',
        color: '#475569',
      },
    );
    expect(container.querySelector('.pc-tip-basket')).toBeNull();
  });

  it('masks the tag exposure and P&L but keeps its % visible', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    try {
      const { container } = renderTip(
        [],
        { basket: { nav: D('2000'), windowPnl: D('-50'), pct: D('-0.025') } },
        { name: '短線', color: '#475569' },
      );
      const block = container.querySelector('.pc-tip-basket');
      expect(block?.querySelector('.pc-tip-basket-nav')?.textContent).toBe(
        '****',
      );
      const values = [...(block?.querySelectorAll('.pc-tip-row-value') ?? [])];
      expect(values.map((el) => el.textContent)).toEqual(['****', '-2.50%']);
    } finally {
      localStorage.removeItem('rtj.maskAmounts');
    }
  });

  it('renders nothing when inactive or without a row', () => {
    const { container } = render(
      <MaskingProvider>
        <ChartTooltip
          active={false}
          payload={[]}
          benchmarks={[]}
          currency="USD"
          basket={null}
        />
      </MaskingProvider>,
    );
    expect(container.firstChild).toBeNull();
  });
});
