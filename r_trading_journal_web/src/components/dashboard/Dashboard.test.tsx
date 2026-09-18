import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Decimal } from '../../utils/decimal';
import type { PortfolioMetrics } from '../../types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, opts?: Record<string, unknown>) =>
      opts && ('date' in opts || 'count' in opts)
        ? `${k} ${String(opts.date ?? opts.count)}`
        : k,
    i18n: { language: 'en' },
  }),
}));

// The chart owns its own data fetching (TanStack hooks) and has its own
// test file — stub it so Dashboard tests stay provider-free.
vi.mock('./performance/PerformanceChartCard', () => ({
  PerformanceChartCard: () => <div data-testid="performance-chart" />,
}));

import { Dashboard } from './Dashboard';
import { MaskingProvider } from '../../masking-context';

const D = (v: string) => new Decimal(v);

const METRICS: PortfolioMetrics = {
  nav: D('125430.50'),
  totalPnl: D('12345.67'),
  xirr: D('12.34'),
  projectedAnnualReturn: D('9.13'),
  ytdReturn: D('5.67'),
  ytdReturnTwr: D('5.05'),
  ytdPnl: D('4321'),
  pnlSinceInceptionReturn: D('15.20'),
  pnlSinceInceptionReturnTwr: D('-14.80'),
  dayPnl: D('432.10'),
  dayPnlReturn: D('0.35'),
  inceptionDate: '2024-03-12',
  marketExposure: D('95430.50'),
  exposurePercent: D('76.08'),
  cashBalance: D('30000'),
  currentYear: 2026,
  hasTransactions: true,
  fxRatesAsOf: null,
  fxRatesStale: false,
};

function renderDashboard(over: Partial<Parameters<typeof Dashboard>[0]> = {}) {
  return render(
    <MaskingProvider>
      <Dashboard
        metrics={METRICS}
        currency="USD"
        updatedAt={Date.now()}
        {...over}
      />
    </MaskingProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

describe('Dashboard', () => {
  it('renders the four KPI cards with formatted base-currency values', () => {
    const { container } = renderDashboard();
    const values = [...container.querySelectorAll('.ds-stat-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual([
      '$125,430.50USD', // NAV
      '+$12,345.67USD', // P&L since inception (signed)
      '+$4,321.00USD', // P&L YTD (signed)
      '$95,430.50USD', // Exposure
    ]);
    // Exposure sub: unsigned 1dp percent of NAV + cash.
    expect(screen.getByText('76.1%')).toBeInTheDocument();
    expect(screen.getByText('$30,000.00')).toBeInTheDocument();
    // Since-inception caption from inceptionDate.
    expect(
      screen.getByText('dashboard.sinceDate Mar 12, 2024'),
    ).toBeInTheDocument();
  });

  it('tones P&L values by sign and shows the money-weighted pills by default', () => {
    const { container } = renderDashboard();
    const pos = container.querySelectorAll('.ds-stat-value--pos');
    expect(pos).toHaveLength(2); // both P&L cards positive
    expect(screen.getByText('+15.20%').className).toContain('ds-delta--pos');
    expect(screen.getByText('+5.67%').className).toContain('ds-delta--pos');
  });

  it('switches one card to TWRR independently and persists the pick', () => {
    renderDashboard();
    // Toggles render in DOM order: since-inception card first, YTD second.
    const twrrTabs = screen.getAllByRole('tab', {
      name: 'dashboard.methodTwrr',
    });
    fireEvent.click(twrrTabs[1]); // YTD card

    expect(screen.getByText('+5.05%')).toBeInTheDocument(); // YTD now TWRR
    expect(screen.getByText('+15.20%')).toBeInTheDocument(); // inception stays XIRR
    expect(localStorage.getItem('rp-dash-ytd-method')).toBe('twrr');
    expect(localStorage.getItem('rp-dash-incep-method')).toBe('xirr');

    fireEvent.click(twrrTabs[0]); // since-inception card
    expect(screen.getByText('-14.80%').className).toContain('ds-delta--neg');
    expect(localStorage.getItem('rp-dash-incep-method')).toBe('twrr');
  });

  it('renders a neutral -- pill for a null return rate (gap, not 0)', () => {
    renderDashboard({
      metrics: { ...METRICS, ytdReturn: null, inceptionDate: null },
    });
    const pill = screen.getByText('--');
    expect(pill.className).toContain('ds-delta');
    expect(pill.className).not.toContain('ds-delta--');
    // No fabricated since-caption without an inception date.
    expect(screen.queryByText(/dashboard\.sinceDate/)).toBeNull();
  });

  it('degrades every figure to -- when FX rates are unavailable', () => {
    const { container } = renderDashboard({ fxRatesMissing: true });
    const values = [...container.querySelectorAll('.ds-stat-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual(['--USD', '--USD', '--USD', '--USD']);
    expect(container.querySelectorAll('.ds-stat-value--pos')).toHaveLength(0);
  });

  it('degrades every figure to -- when live price data is unavailable (FX-parity)', () => {
    const { container } = renderDashboard({ priceDataMissing: true });
    const values = [...container.querySelectorAll('.ds-stat-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual(['--USD', '--USD', '--USD', '--USD']);
    expect(container.querySelectorAll('.ds-stat-value--pos')).toHaveLength(0);
  });

  it('shows -- for the fetch time when the data has never loaded', () => {
    renderDashboard({ updatedAt: 0 });
    // Both the page-head chip and the NAV sub-line show the gap.
    expect(screen.getAllByText('--')).toHaveLength(2);
  });

  it('masks every money figure as **** (keeping percentages) when masking is on', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    const { container } = renderDashboard();
    const values = [...container.querySelectorAll('.ds-stat-value')].map(
      (el) => el.textContent,
    );
    // All four KPI money values masked; the currency chip stays.
    expect(values).toEqual(['****USD', '****USD', '****USD', '****USD']);
    // Percentages stay visible; the cash sub-line money is masked.
    expect(screen.getByText('+15.20%')).toBeInTheDocument();
    expect(screen.getByText('76.1%')).toBeInTheDocument();
    expect(screen.queryByText('$30,000.00')).toBeNull();
  });

  it('keeps -- (gap) visible while masked — a gap is never disguised as a hidden value', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    const { container } = renderDashboard({ fxRatesMissing: true });
    const values = [...container.querySelectorAll('.ds-stat-value')].map(
      (el) => el.textContent,
    );
    expect(values).toEqual(['--USD', '--USD', '--USD', '--USD']);
  });
});

describe('Dashboard — page heading', () => {
  beforeEach(() => localStorage.clear());

  it('keeps an h1 for the outline, but never a VISIBLE duplicate title', () => {
    // The nav names the page, so a visible title here was duplication — but
    // deleting the element outright left the page with no h1 at any
    // breakpoint.
    const { container } = renderDashboard();
    const h1 = container.querySelector('h1');
    expect(h1).not.toBeNull();
    expect(h1?.className).toContain('sr-only');
    // Present at EVERY width: AuthenticatedLayout no longer renders its
    // generic mobile heading on `/`, so this is the only h1 on the page and
    // must not be hidden at any breakpoint.
    expect(h1?.className).not.toContain('hidden');
    expect(h1?.className).not.toContain('md:block');
  });

  it('renders no announcement banner of its own', () => {
    // Announcements render once, in AuthenticatedLayout's single stack — two
    // independent stacks would show as two identical groups on this page.
    const { container } = renderDashboard({
      metrics: { ...METRICS, fxRatesStale: true },
    });
    expect(container.querySelector('.ds-banner')).toBeNull();
  });
});
