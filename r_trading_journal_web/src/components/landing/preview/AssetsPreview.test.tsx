import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../../i18n';

// Any request to the server would fail this test: the visitor is not signed
// in, and the preview must not load anything.
const apiClient = vi.hoisted(() => vi.fn());
vi.mock('../../../utils/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/api/client')>()),
  apiClient,
}));

import { AssetsPreview } from './AssetsPreview';
import { resetDemoForTests } from '../demo/demoQueries';

function renderPreview() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AssetsPreview />
    </I18nextProvider>,
  );
}

describe('AssetsPreview', () => {
  beforeEach(() => {
    apiClient.mockReset();
    resetDemoForTests();
    // jsdom has no `matchMedia`; any answer will do here.
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  });

  /** The fields drawn for each asset type (only the picked one is shown). */
  const fieldsOf = (container: HTMLElement, type: string) =>
    container.querySelector(`[data-asset-type="${type}"]`);

  it('starts on Custom with the sample card typed in, and calls no API', async () => {
    await i18n.changeLanguage('en');
    const { container } = renderPreview();
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(fieldsOf(container, 'CUSTOM')).toBeVisible();
    expect(fieldsOf(container, 'STOCK')).not.toBeVisible();
    expect(fieldsOf(container, 'CRYPTO')).not.toBeVisible();
    expect(container.querySelector('#customTicker')).toHaveValue(
      i18n.t('landing.sampleCustomTicker'),
    );
    expect(container.querySelector('#customName')).toHaveValue(
      i18n.t('landing.sampleCustomName'),
    );
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('shows the fields of the type the visitor picks, without calling the API', async () => {
    await i18n.changeLanguage('en');
    const user = userEvent.setup();
    const { container } = renderPreview();

    await user.click(screen.getByRole('button', { name: 'Stock' }));
    expect(fieldsOf(container, 'STOCK')).toBeVisible();
    expect(fieldsOf(container, 'CUSTOM')).not.toBeVisible();
    expect(container.querySelector('#ticker')).toHaveValue('NVDA');

    await user.click(screen.getByRole('button', { name: 'Crypto' }));
    expect(fieldsOf(container, 'CRYPTO')).toBeVisible();
    expect(fieldsOf(container, 'STOCK')).not.toBeVisible();
    expect(fieldsOf(container, 'CRYPTO')).toHaveTextContent('BTC (Bitcoin)');

    expect(apiClient).not.toHaveBeenCalled();
  });

  it('lets only the asset type buttons be used', () => {
    renderPreview();
    // Every other button, field and heading is inert (only a picture), so
    // the three type buttons are all a screen reader or keyboard reaches.
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Stock',
      'Crypto',
      'Custom',
    ]);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
