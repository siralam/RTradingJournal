import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getAuthProfile } from '../utils/api/auth';
import { queryKeys } from './queryKeys';

/**
 * Reads the authenticated user's profile (email, hasPassword, linkedProviders).
 * Shared by the Profile, Password, and Connections settings panels. Cache is
 * invalidated by the Password and Connections mutations when they ship.
 */
export function useAuthProfile(enabled = true) {
  return useQuery({
    queryKey: queryKeys.auth.profile,
    queryFn: getAuthProfile,
    enabled,
    placeholderData: keepPreviousData,
  });
}
