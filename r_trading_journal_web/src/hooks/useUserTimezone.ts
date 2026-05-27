import { useUserSettings } from './useUserSettings';

/**
 * Returns the user's saved IANA timezone string, or `null` while settings are
 * still loading / unavailable.
 *
 * Callers that need a fallback for display should use `useUserTimezone() ?? 'UTC'`.
 */
export function useUserTimezone(): string | null {
  const settingsQuery = useUserSettings();
  return settingsQuery.data?.timezone ?? null;
}
