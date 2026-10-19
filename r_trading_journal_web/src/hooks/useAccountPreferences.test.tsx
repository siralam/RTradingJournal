import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Decimal } from '../utils/decimal';

const updateUserSettings = vi.fn();
vi.mock('../utils/api', () => ({
  updateUserSettings: (...args: unknown[]) => updateUserSettings(...args),
}));

import i18n, { PREFERRED_LANGUAGE_STORAGE_KEY } from '../i18n';
import type { UserSettings } from '../types';
import { consumeFreshLogin, markFreshLogin } from '../utils/devicePreferences';
import { PRICE_COLORS_STORAGE_KEY } from '../utils/priceColors';
import { THEME_STORAGE_KEY } from '../utils/theme';
import { useAccountPreferences } from './useAccountPreferences';

function settings(
  preferredLanguage: string | null,
  theme: 'light' | 'dark' | null,
  priceColors: 'up-green' | 'up-red' | null = null,
): UserSettings {
  return {
    currency: 'USD',
    rPercentage: new Decimal('1'),
    reachedAiUsageCap: false,
    isAdmin: false,
    attachmentsEnabled: false,
    preferredLanguage,
    theme,
    priceColors,
    displayName: 'tester',
  };
}

let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

/** A visitor picked Chinese + dark on the signed-out front page. */
function deviceHasPicks() {
  localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, 'zh-TW');
  localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  document.documentElement.dataset.theme = 'dark';
}

beforeEach(() => {
  queryClient = new QueryClient();
  updateUserSettings.mockReset();
  consumeFreshLogin(); // start every test without a pending login
});

afterEach(async () => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.priceDirection;
  await i18n.changeLanguage('en');
});

describe('useAccountPreferences', () => {
  it('touches nothing while the settings are still loading', () => {
    deviceHasPicks();
    markFreshLogin();
    renderHook(() => useAccountPreferences(true, undefined), { wrapper });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('zh-TW');
    expect(updateUserSettings).not.toHaveBeenCalled();
    // The login is still waiting for the settings.
    expect(consumeFreshLogin()).toBe(true);
  });

  it('saves the device picks to an account that has none, right after login', async () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockResolvedValue(settings('zh-TW', 'dark'));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    renderHook(() => useAccountPreferences(true, settings(null, null)), {
      wrapper,
    });

    expect(updateUserSettings).toHaveBeenCalledTimes(1);
    expect(updateUserSettings).toHaveBeenCalledWith({
      preferredLanguage: 'zh-TW',
      theme: 'dark',
    });
    // The picks stay on screen while the save is on its way.
    expect(document.documentElement.dataset.theme).toBe('dark');
    await waitFor(() => expect(i18n.language).toBe('zh-TW'));
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
  });

  it('leaves the refetch to a theme click that is still saving', async () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockResolvedValue(settings('zh-TW', 'dark'));
    // A theme toggle is on its way (useThemeToggle refetches when it lands).
    vi.spyOn(queryClient, 'isMutating').mockReturnValue(1);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    renderHook(() => useAccountPreferences(true, settings(null, null)), {
      wrapper,
    });
    await waitFor(() => expect(updateUserSettings).toHaveBeenCalled());
    await Promise.resolve();
    await Promise.resolve();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('keeps the account value when the account already has one', async () => {
    deviceHasPicks();
    markFreshLogin();
    renderHook(() => useAccountPreferences(true, settings('en', 'light')), {
      wrapper,
    });
    expect(updateUserSettings).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    await waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('does not copy on a normal page load (not a login)', () => {
    // The device copy may be an old mirror of the account. A user who chose
    // "System" (null) elsewhere must not have it undone by this device.
    deviceHasPicks();
    renderHook(() => useAccountPreferences(true, settings(null, null)), {
      wrapper,
    });
    expect(updateUserSettings).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it('keeps the pick on screen when a refetch still says null during the save', () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockReturnValue(new Promise(() => {})); // never lands
    const { rerender } = renderHook(
      ({ s }: { s: UserSettings }) => useAccountPreferences(true, s),
      { wrapper, initialProps: { s: settings(null, null) } },
    );
    // A refetch returns a new object with the same null values; then an
    // unrelated field changes too.
    rerender({ s: { ...settings(null, null), currency: 'HKD' } });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(updateUserSettings).toHaveBeenCalledTimes(1);
  });

  it('keeps the pick for this session when the save fails', async () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockRejectedValue(new Error('offline'));
    renderHook(() => useAccountPreferences(true, settings(null, null)), {
      wrapper,
    });
    await waitFor(() => expect(updateUserSettings).toHaveBeenCalled());
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('lets a later "not chosen" in Settings win after a failed save', async () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockRejectedValue(new Error('offline'));
    const { rerender } = renderHook(
      ({ s }: { s: UserSettings }) => useAccountPreferences(true, s),
      { wrapper, initialProps: { s: settings(null, null) } },
    );
    await waitFor(() => expect(updateUserSettings).toHaveBeenCalled());
    await Promise.resolve(); // let the rejection handler run

    // The user saves a theme, then goes back to "not chosen".
    rerender({ s: settings(null, 'dark') });
    rerender({ s: settings(null, null) });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('sends one save under StrictMode (effects run twice)', () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockReturnValue(new Promise(() => {}));
    const strictWrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>{wrapper({ children })}</StrictMode>
    );
    renderHook(() => useAccountPreferences(true, settings(null, null)), {
      wrapper: strictWrapper,
    });
    expect(updateUserSettings).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('forgets a pending pick at sign-out', () => {
    deviceHasPicks();
    markFreshLogin();
    updateUserSettings.mockReturnValue(new Promise(() => {}));
    const { rerender } = renderHook(
      ({ auth, s }: { auth: boolean; s: UserSettings | undefined }) =>
        useAccountPreferences(auth, s),
      {
        wrapper,
        initialProps: {
          auth: true,
          s: settings(null, null) as UserSettings | undefined,
        },
      },
    );
    rerender({ auth: false, s: undefined });
    // Another account (not a fresh login here) with nothing saved.
    rerender({ auth: true, s: settings(null, null) });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('does nothing while signed out', () => {
    deviceHasPicks();
    renderHook(() => useAccountPreferences(false, undefined), { wrapper });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY)).toBe('zh-TW');
  });

  describe('price colours', () => {
    it("shows the account's red-up choice and keeps a device copy", () => {
      renderHook(
        () => useAccountPreferences(true, settings('en', null, 'up-red')),
        { wrapper },
      );
      expect(document.documentElement.dataset.priceDirection).toBe('up-red');
      expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBe('up-red');
    });

    it('lets the account win over a device copy, even right after login', () => {
      // No device-to-account carry-over: the copy only ever came from an
      // account, so there is nothing of the device's own to save.
      localStorage.setItem(PRICE_COLORS_STORAGE_KEY, 'up-red');
      document.documentElement.dataset.priceDirection = 'up-red';
      markFreshLogin();
      renderHook(
        () => useAccountPreferences(true, settings('en', 'light', 'up-green')),
        { wrapper },
      );
      expect(document.documentElement.dataset.priceDirection).toBeUndefined();
      expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBe('up-green');
      expect(updateUserSettings).not.toHaveBeenCalled();
    });

    it('lets the browser language decide for an account with no choice (null)', () => {
      // A copy left by another account must not stick.
      localStorage.setItem(PRICE_COLORS_STORAGE_KEY, 'up-green');
      const language = vi
        .spyOn(navigator, 'language', 'get')
        .mockReturnValue('zh-TW');
      try {
        renderHook(
          () => useAccountPreferences(true, settings('en', 'light', null)),
          { wrapper },
        );
        expect(document.documentElement.dataset.priceDirection).toBe('up-red');
        expect(localStorage.getItem(PRICE_COLORS_STORAGE_KEY)).toBeNull();
      } finally {
        language.mockRestore();
      }
    });

    it('keeps the device copy while loading and while signed out', () => {
      document.documentElement.dataset.priceDirection = 'up-red';
      renderHook(() => useAccountPreferences(true, undefined), { wrapper });
      renderHook(() => useAccountPreferences(false, undefined), { wrapper });
      expect(document.documentElement.dataset.priceDirection).toBe('up-red');
    });
  });
});
