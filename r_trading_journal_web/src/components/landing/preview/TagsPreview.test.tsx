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

import { TagsPreview } from './TagsPreview';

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
        <TagsPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('TagsPreview', () => {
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

  it('shows the exposure card and the chart with the AI tag picked, and never calls the server', () => {
    renderPreview();
    expect(
      screen.getByRole('img', {
        name: 'A sample of exposure by tag: how much of the portfolio each tag holds, for AI infrastructure, Crypto and three NVDA strategies, Strong hold, Trend following and Swing trade.',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: "A sample performance chart: the AI infrastructure tag's return over one year against the whole portfolio, SPY and QQQ, with one day's details shown.",
      }),
    ).toBeInTheDocument();
    // The exposure card's biggest row: the AI tag, as much as its chart
    // line ends on.
    expect(screen.getByText('$165,889')).toBeInTheDocument();
    expect(screen.getByText('32.4%')).toBeInTheDocument();
    // The chart's legend has the portfolio, the tag and both benchmarks.
    expect(screen.getByText('My portfolio')).toBeInTheDocument();
    expect(screen.getByText('+37.77%')).toBeInTheDocument();
    expect(screen.getByText('+63.11%')).toBeInTheDocument();
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(screen.getByText('QQQ')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it("ignores the visitor's own chart picks", () => {
    localStorage.setItem('rp-dash-perf-tag', JSON.stringify('some-real-tag'));
    localStorage.setItem('rp-dash-perf-benchmarks', JSON.stringify(['IWM']));
    renderPreview();
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(screen.queryByText('IWM')).not.toBeInTheDocument();
  });

  it('shows the tag names in Chinese', async () => {
    await i18n.changeLanguage('zh-TW');
    renderPreview();
    expect(screen.getAllByText('AI 基建').length).toBeGreaterThan(0);
    expect(screen.getByText('加密貨幣')).toBeInTheDocument();
    expect(screen.getByText('堅定持有')).toBeInTheDocument();
  });
});
