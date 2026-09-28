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

import { CurrenciesPreview } from './CurrenciesPreview';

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
        <CurrenciesPreview />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

describe('CurrenciesPreview', () => {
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

  it('shows the NAV in US dollars and each P&L in US dollars and its own currency, with no server calls', () => {
    renderPreview();
    expect(screen.getByText('$512,374.78')).toBeInTheDocument();
    for (const code of ['JPY', 'HKD', 'EUR', 'USD']) {
      expect(screen.getAllByText(code).length).toBeGreaterThan(0);
    }
    // jsdom does not apply CSS, so both the rows (desktop) and the cards
    // (phone) are in the page. Sony, in yen: US dollars first, yen under it.
    expect(screen.getAllByText('+$5,896.00')).toHaveLength(2);
    expect(screen.getAllByText('+¥880,000')).toHaveLength(2);
    expect(screen.getAllByText('+HK$75,040.00')).toHaveLength(2);
    expect(screen.getAllByText('+€2,902.50')).toHaveLength(2);
    // The US dollar position is a row only: the phone leaves its card out.
    expect(screen.getAllByText('+$22,906.00')).toHaveLength(1);
    expect(screen.getByText('just now')).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('shows amounts even when this device hides amounts', () => {
    localStorage.setItem('rtj.maskAmounts', 'true');
    renderPreview();
    expect(screen.getByText('$512,374.78')).toBeInTheDocument();
    expect(screen.getAllByText('+¥880,000')).toHaveLength(2);
  });

  it('is one picture to screen readers and cannot be used', async () => {
    const { container } = renderPreview();
    const frame = screen.getByRole('img', {
      name: 'A sample of open positions in Japanese yen, Hong Kong dollars, euros and US dollars, under one total net asset value of $512,374.78.',
    });
    const stage = container.querySelector('.lp-preview-stage');
    expect(stage).toHaveAttribute('inert');
    expect(frame.lastElementChild).toHaveClass('lp-preview-shield');

    await i18n.changeLanguage('zh-TW');
    expect(
      screen.getByRole('img', {
        name: /日圓、港元、歐元及美元.*\$512,374\.78/,
      }),
    ).toBeInTheDocument();
  });

  it.each([
    [375, '400px'],
    [900, '1180px'],
    [1440, '1180px'],
  ])('on a %ipx screen, draws on a %s wide stage', (width, stage) => {
    setScreenWidth(width);
    const { container } = renderPreview();
    expect(
      container.querySelector<HTMLElement>('.lp-preview-stage')!.style.width,
    ).toBe(stage);
  });
});
