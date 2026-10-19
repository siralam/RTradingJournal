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

import { StrategiesPreview } from './StrategiesPreview';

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
        <StrategiesPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('StrategiesPreview', () => {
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
  // (phone) are in the page.
  it("shows the demo account's NVDA positions, with no server calls", () => {
    renderPreview();
    expect(screen.getAllByText('+$28,335.00')).toHaveLength(2);
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('shows amounts even when this device hides amounts', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    renderPreview();
    expect(screen.getAllByText('+$28,335.00')).toHaveLength(2);
  });
});
