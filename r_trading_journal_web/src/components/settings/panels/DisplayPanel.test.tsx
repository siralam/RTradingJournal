import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserSettings } from '../../../types';

const mutate = vi.fn();
let saved: UserSettings['priceColors'] = null;

vi.mock('../../../hooks', () => ({
  useUserSettings: () => ({
    isLoading: false,
    data: { priceColors: saved } as Partial<UserSettings>,
  }),
  useUpdateUserSettings: () => ({ mutate, isPending: false }),
}));
vi.mock('../../DialogProvider', () => ({
  useDialog: () => ({ success: vi.fn(), error: vi.fn() }),
}));
// The guard needs a data router; it is not what these tests are about.
vi.mock('../useUnsavedGuard', () => ({ useUnsavedGuard: () => {} }));

import i18n from '../../../i18n';
import { DisplayPanel } from './DisplayPanel';

function saveButton() {
  return screen.getByRole('button', { name: /save/i });
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
  mutate.mockReset();
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-TW');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DisplayPanel', () => {
  it('selects nothing for a user who has not chosen, and says what is shown', () => {
    saved = null;
    render(<DisplayPanel />);
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }
    expect(saveButton()).toBeDisabled();
    // zh-TW browser → red up is what the user sees until they choose.
    expect(screen.getByText(/Red up, green down”/)).toBeInTheDocument();
  });

  it('lets a new user save the option their browser already shows', async () => {
    // The bug this guards: pre-selecting the browser's pick left Save
    // disabled for it, so that choice could never be saved.
    saved = null;
    render(<DisplayPanel />);
    await userEvent.click(
      screen.getByRole('radio', { name: /Red up, green down/ }),
    );
    expect(saveButton()).toBeEnabled();
    await userEvent.click(saveButton());
    expect(mutate).toHaveBeenCalledWith(
      { priceColors: 'up-red' },
      expect.anything(),
    );
  });

  it('selects a saved choice and only enables Save for a change', async () => {
    saved = 'up-green';
    render(<DisplayPanel />);
    expect(
      screen.getByRole('radio', { name: /Green up, red down/ }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByText(/browser language/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('radio', { name: /Red up, green down/ }),
    );
    expect(saveButton()).toBeEnabled();
  });
});
