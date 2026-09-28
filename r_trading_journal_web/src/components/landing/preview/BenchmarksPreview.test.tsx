import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../../i18n';
import { MaskingProvider } from '../../../masking-context';

// Any request to the server would fail this test: the visitor is not signed
// in, and the preview must live on sample data only.
const apiClient = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/api/client')>()),
  apiClient,
}));

import { BenchmarksPreview } from './BenchmarksPreview';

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
        <BenchmarksPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('BenchmarksPreview', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    void i18n.changeLanguage('en');
    apiClient.mockReset();
    localStorage.clear();
    setScreenWidth(1280);
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('shows the chart against SPY and QQQ and never calls the server', () => {
    renderPreview();
    expect(
      screen.getByRole('img', {
        name: "A sample performance chart: a portfolio's return over one year against SPY and QQQ, with one day's details shown.",
      }),
    ).toBeInTheDocument();
    // The legend shows each line's one-year result.
    expect(screen.getByText('+38.47%')).toBeInTheDocument();
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(screen.getByText('+17.12%')).toBeInTheDocument();
    expect(screen.getByText('QQQ')).toBeInTheDocument();
    expect(screen.getByText('+22.36%')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it("ignores the visitor's own chart picks", () => {
    localStorage.setItem(
      'rp-dash-perf-benchmarks',
      JSON.stringify(['IWM', 'VTI', 'ARKK']),
    );
    renderPreview();
    expect(screen.getByText('SPY')).toBeInTheDocument();
    expect(screen.queryByText('IWM')).not.toBeInTheDocument();
  });
});
