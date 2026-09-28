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

import { ImportPreview } from './ImportPreview';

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
        <ImportPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

const NOTE =
  'Importing is done on a computer. Everything else works on your phone too.';

describe('ImportPreview', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    // The demo account moves with the calendar: fix the day. Only the date
    // is faked; the screen's timers run as normal.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-28T12:00:00Z'));
    void i18n.changeLanguage('en');
    apiClient.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetDemoForTests();
    window.matchMedia = originalMatchMedia;
  });

  it("shows the chat and the preview of the account's trades on a computer", () => {
    setScreenWidth(1280);
    const { container } = renderPreview();
    expect(
      screen.getByRole('img', {
        name: "A sample AI import: a broker's file was uploaded, and the AI found its 15 trades, ready to check and confirm.",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('broker-trades.xlsx')).toBeInTheDocument();
    expect(
      screen.getByText('No, skip the dividends. I will add them myself.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Confirm & import 15 transactions',
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(container.querySelector('.is-chat-only')).toBeNull();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('shows the chat only on a phone, with a note that import is on a computer', () => {
    setScreenWidth(390);
    const { container } = renderPreview();
    expect(
      container.querySelector('.lp-import-preview.is-chat-only'),
    ).not.toBeNull();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });
});
