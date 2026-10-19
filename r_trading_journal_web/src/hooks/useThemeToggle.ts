import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../components/DialogProvider';
import type { UserSettings } from '../types';
import { ApiError, updateUserSettings } from '../utils/api';
import {
  applyTheme,
  useAppliedTheme,
  type AppliedTheme,
  type ThemePreference,
} from '../utils/theme';
import { queryKeys } from './queryKeys';

export const THEME_MUTATION_KEY = ['userSettings', 'theme'] as const;

/**
 * Switch between light and dark, and save the choice on the account.
 *
 * The page changes at once (optimistic). If the save fails, the previous
 * theme comes back and an error dialog explains why. Unlike
 * `useUpdateUserSettings`, this does not refetch portfolio data: a theme
 * change cannot affect any number.
 *
 * Quick repeated clicks: only the LAST pending click may roll back or
 * refetch. An earlier click finishing (or failing) while a later one is
 * still in flight must not undo what the user sees now.
 */
export function useThemeToggle(): {
  theme: AppliedTheme;
  toggleTheme: () => void;
} {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const theme = useAppliedTheme();

  // Counts this click too: 1 means no other theme save is in flight.
  const isOnlyPendingToggle = () =>
    queryClient.isMutating({ mutationKey: THEME_MUTATION_KEY }) <= 1;

  const mutation = useMutation({
    mutationKey: THEME_MUTATION_KEY,
    mutationFn: (next: ThemePreference) => updateUserSettings({ theme: next }),
    onMutate: async (next) => {
      const previousSettings = queryClient.getQueryData<UserSettings>(
        queryKeys.userSettings.all,
      );
      // What is on screen now — also covers settings that never loaded.
      const previousTheme = theme;
      if (previousSettings) {
        // Only cancel when there is data to protect. Cancelling the FIRST
        // settings load would put the query back to "no data, not loading",
        // and pages would render with fallback values (e.g. a USD base
        // currency) until the refetch below.
        await queryClient.cancelQueries({
          queryKey: queryKeys.userSettings.all,
        });
        queryClient.setQueryData<UserSettings>(queryKeys.userSettings.all, {
          ...previousSettings,
          theme: next,
        });
      }
      applyTheme(next);
      return { previousSettings, previousTheme };
    },
    onError: (error, _next, context) => {
      // 401: the API client has already signed the user out (cache cleared).
      // Rolling back here would put the old account's settings back in the
      // cache. The theme just clicked stays on this device, like any pick
      // made on the signed-out front page.
      if (error instanceof ApiError && error.status === 401) return;
      if (context && isOnlyPendingToggle()) {
        if (context.previousSettings) {
          queryClient.setQueryData(
            queryKeys.userSettings.all,
            context.previousSettings,
          );
          // The saved choice, including `null` (not chosen) — a real value,
          // not a reason to fall back to what was on screen.
          applyTheme(context.previousSettings.theme);
        } else {
          applyTheme(context.previousTheme);
        }
      }
      void dialog.error(t('settings.settingsSaveFailed'));
    },
    onSettled: (_data, error) => {
      if (error instanceof ApiError && error.status === 401) return;
      // Refetching while a later click is still saving would briefly show
      // the server's older value. The last click refetches for everyone.
      if (!isOnlyPendingToggle()) return;
      void queryClient.invalidateQueries({
        queryKey: queryKeys.userSettings.all,
      });
    },
  });

  return {
    theme,
    toggleTheme: () => mutation.mutate(theme === 'dark' ? 'light' : 'dark'),
  };
}
