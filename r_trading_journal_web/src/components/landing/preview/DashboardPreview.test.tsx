import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../../i18n';
import { MaskingProvider } from '../../../masking-context';
import { resetDemoForTests } from '../demo/demoQueries';

// Any request to the server would fail this test: the visitor is not signed
// in, and the preview must live on sample data only.
const apiClient = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/api/client')>()),
  apiClient,
}));

import { DashboardPreview } from './DashboardPreview';

/** jsdom has no `matchMedia`; pretend the screen is `width` pixels wide. */
function setScreenWidth(width: number) {
  window.matchMedia = ((query: string) => ({
    matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

function renderPreview() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MaskingProvider>
        <DashboardPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('DashboardPreview', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    // The demo account moves with the calendar: fix the day, so the
    // numbers are the same on every run. Only the date is faked; the
    // chart's timers run as normal.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-28T12:00:00Z'));
    void i18n.changeLanguage('en');
    apiClient.mockReset();
    localStorage.clear();
    setScreenWidth(1280);
  });
  afterEach(() => {
    vi.useRealTimers();
    resetDemoForTests();
    window.matchMedia = originalMatchMedia;
  });

  it("shows the dashboard with the demo account's numbers and never calls the server", () => {
    renderPreview();
    expect(screen.getByText('$512,374.78')).toBeInTheDocument();
    expect(screen.getByText('+21.35%')).toBeInTheDocument();
    expect(screen.getByText('+98.82%')).toBeInTheDocument();
    // The chart got its lines: the legend shows each line's 1-year result.
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(screen.getByText('QQQ')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it("ignores the visitor's own picks and hide-amounts setting", () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    localStorage.setItem(
      'rp-dash-perf-range',
      JSON.stringify({ timeframe: '7D' }),
    );
    localStorage.setItem('rp-dash-perf-benchmarks', JSON.stringify([]));
    localStorage.setItem('rp-dash-ytd-method', 'twrr');
    renderPreview();
    expect(screen.getByText('$512,374.78')).toBeInTheDocument();
    expect(screen.getByText('+21.35%')).toBeInTheDocument();
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(
      screen.getAllByText(i18n.t('dashboard.range1y')).length,
    ).toBeGreaterThan(0);
    // …and does not change them either.
    expect(localStorage.getItem('rp-dash-perf-range')).toBe(
      JSON.stringify({ timeframe: '7D' }),
    );
    expect(localStorage.getItem('rp-dash-ytd-method')).toBe('twrr');
  });

  it('is one picture to screen readers and cannot be used', () => {
    const { container } = renderPreview();
    const frame = screen.getByRole('img', {
      name: i18n.t('landing.previewDashboard'),
    });
    const stage = container.querySelector('.lp-preview-stage');
    expect(stage).toHaveAttribute('inert');
    expect(stage).toHaveAttribute('aria-hidden', 'true');
    // The shield sits on top of the content and takes every click.
    expect(frame.lastElementChild).toHaveClass('lp-preview-shield');
  });

  it.each([
    [375, '390px'],
    [700, '720px'],
    [900, '960px'],
    [1440, '1280px'],
  ])(
    'on a %ipx screen, draws the layout on a %s wide stage',
    (width, stage) => {
      setScreenWidth(width);
      const { container } = renderPreview();
      expect(
        container.querySelector<HTMLElement>('.lp-preview-stage')!.style.width,
      ).toBe(stage);
    },
  );
});
