import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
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
    // jsdom has no `matchMedia`; any answer will do here.
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  });

  it('shows Custom picked with the sample card typed in, and calls no API', async () => {
    await i18n.changeLanguage('en');
    const { container } = renderPreview();
    const picked = container.querySelectorAll('[aria-selected="true"]');
    expect(picked).toHaveLength(1);
    expect(picked[0]).toHaveTextContent('Custom');
    expect(container.querySelector('#customTicker')).toHaveValue(
      i18n.t('landing.sampleCustomTicker'),
    );
    expect(container.querySelector('#customName')).toHaveValue(
      i18n.t('landing.sampleCustomName'),
    );
    expect(apiClient).not.toHaveBeenCalled();
  });
});
