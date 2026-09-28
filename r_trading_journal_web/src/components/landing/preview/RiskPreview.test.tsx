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

import { RiskPreview } from './RiskPreview';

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
        <RiskPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('RiskPreview', () => {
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

  // jsdom does not apply CSS, so both the rows (desktop) and the cards
  // (phone) are in the page; each shows every R value.
  it('shows 1R and each trade in R, in rows and in cards, with no server calls', () => {
    renderPreview();
    expect(screen.getByText('$5,123.75')).toBeInTheDocument();
    expect(screen.getByText('1R')).toBeInTheDocument(); // NVDA row
    expect(screen.getByText('1.2R')).toBeInTheDocument(); // BTC row
    expect(screen.getByText('Size 1R')).toBeInTheDocument(); // NVDA card
    expect(screen.getByText('Size 1.2R')).toBeInTheDocument(); // BTC card
    // Toyota: the closed row and the closed card.
    expect(screen.getAllByText('−1.0R')).toHaveLength(2);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('shows amounts even when this device hides amounts', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    renderPreview();
    expect(screen.getByText('$5,123.75')).toBeInTheDocument();
  });

  it('is one picture to screen readers and cannot be used', () => {
    const { container } = renderPreview();
    // The label's numbers come from the sample data.
    const frame = screen.getByRole('img', {
      name: 'A sample of trades measured in R: 1R is 1% of NAV, an NVDA position sized at 1R, a Bitcoin position sized at 1.2R and a Toyota trade stopped out at −1.0R.',
    });
    const stage = container.querySelector('.lp-preview-stage');
    expect(stage).toHaveAttribute('inert');
    expect(stage).toHaveAttribute('aria-hidden', 'true');
    expect(frame.lastElementChild).toHaveClass('lp-preview-shield');
  });

  it.each([
    [375, '400px'],
    [900, '480px'],
    [1440, '720px'],
  ])('on a %ipx screen, draws on a %s wide stage', (width, stage) => {
    setScreenWidth(width);
    const { container } = renderPreview();
    expect(
      container.querySelector<HTMLElement>('.lp-preview-stage')!.style.width,
    ).toBe(stage);
  });
});
