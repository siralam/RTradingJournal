import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { readCachedPreference } from '../i18n';
import type { UserSettings } from '../types';
import { updateUserSettings } from '../utils/api';
import {
  consumeFreshLogin,
  preferencesToAdopt,
  type PreferencePatch,
} from '../utils/devicePreferences';
import { applyLanguagePreference } from '../utils/language';
import { applyPriceColors } from '../utils/priceColors';
import { applyTheme, readStoredTheme } from '../utils/theme';
import { queryKeys } from './queryKeys';
import { THEME_MUTATION_KEY } from './useThemeToggle';

/**
 * Show the signed-in account's theme, language and up/down price colours.
 *
 * Nothing happens until the settings have loaded (`settings` is
 * `undefined` until then). Until that moment the page keeps this device's
 * copy — set by `public/theme-init.js` and the i18n start-up. Resetting while
 * loading would flash a dark-mode user white, and would throw away a pick
 * made on the signed-out front page.
 *
 * Right after a login (see `markFreshLogin`), any value the account does not
 * have yet (`null`) is taken from the device and saved to the account.
 */
export function useAccountPreferences(
  isAuthenticated: boolean,
  settings: UserSettings | undefined,
): void {
  const queryClient = useQueryClient();
  const loaded = settings !== undefined;
  const savedTheme = settings?.theme ?? null;
  const savedLanguage = settings?.preferredLanguage ?? null;

  // Device picks while their save to the account is on its way. Until it
  // lands, a settings refetch still says `null`; this keeps the pick on
  // screen instead of flipping back to the defaults.
  const pendingRef = useRef<PreferencePatch>({});

  useEffect(() => {
    // A pending pick belongs to the account that was signed in.
    if (!isAuthenticated) pendingRef.current = {};
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated || !loaded) return;
    const account = { preferredLanguage: savedLanguage, theme: savedTheme };
    if (consumeFreshLogin()) {
      const patch = preferencesToAdopt(account, {
        preferredLanguage: readCachedPreference(),
        theme: readStoredTheme(),
      });
      if (Object.keys(patch).length > 0) {
        pendingRef.current = patch;
        // The raw call, not useUpdateUserSettings: that one also refetches
        // metrics and positions, which a theme or language cannot change.
        updateUserSettings(patch).then(
          () => {
            pendingRef.current = {};
            // A theme click made during this save refetches for itself when
            // it lands (see useThemeToggle). Refetching now could briefly show
            // the server's older value.
            if (queryClient.isMutating({ mutationKey: THEME_MUTATION_KEY }) > 0)
              return;
            void queryClient.invalidateQueries({
              queryKey: queryKeys.userSettings.all,
            });
          },
          () => {
            // Only a nicety, so no error dialog on a fresh login. The pick
            // stays on screen (nothing re-applies until the settings change),
            // and the user can still save it in Settings. The pending value
            // must go now: kept, it would override a later real choice of
            // "not chosen" (null) in Settings.
            pendingRef.current = {};
          },
        );
      }
    }
    const pending = pendingRef.current;
    applyTheme(account.theme ?? pending.theme ?? null);
    void applyLanguagePreference(
      account.preferredLanguage ?? pending.preferredLanguage ?? null,
    );
  }, [isAuthenticated, loaded, savedTheme, savedLanguage, queryClient]);

  // Price colours have no switch on the front page, so the device copy only
  // ever comes from an account: nothing to carry over at login. The account
  // just wins — `null` (not chosen) means "decide from the browser language".
  const savedPriceColors = settings?.priceColors ?? null;
  useEffect(() => {
    if (!isAuthenticated || !loaded) return;
    applyPriceColors(savedPriceColors);
  }, [isAuthenticated, loaded, savedPriceColors]);
}
