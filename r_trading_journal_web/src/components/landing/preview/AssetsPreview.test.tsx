import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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
      'CHARIZARD-1ED',
    );
    expect(container.querySelector('#customName')).toHaveValue(
      'Charizard, Base Set 1st Edition (PSA 10)',
    );
    expect(
      screen.getByRole('img', {
        name: 'A sample of the add position dialog: the asset type is Custom, for Charizard, Base Set 1st Edition (PSA 10).',
      }),
    ).toBeInTheDocument();
    expect(apiClient).not.toHaveBeenCalled();
  });

  it('writes the sample name in Chinese too', async () => {
    await i18n.changeLanguage('zh-TW');
    const { container } = renderPreview();
    expect(container.querySelector('#customName')).toHaveValue(
      '噴火龍 基本系列 初版（PSA 10）',
    );
    await i18n.changeLanguage('en');
  });
});
