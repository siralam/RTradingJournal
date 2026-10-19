import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import { getUserSettings, updateUserSettings } from '../utils/api';
import { queryKeys } from './queryKeys';

export function useUserSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.userSettings.all,
    queryFn: getUserSettings,
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * Update a *partial* slice of user settings. The backend PUT merges
 * field-by-field: every panel sends only the field it owns so concurrent
 * edits in another tab (or panel) are not overwritten.
 */
export function useUpdateUserSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Parameters<typeof updateUserSettings>[0]) =>
      updateUserSettings(patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.userSettings.all });
      // R% / base currency live on the portfolio. Changing either
      // recomputes NAV / sizeR / riskInR on the server, so the dashboard
      // and open-positions list both need to refetch.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
    },
  });
}
