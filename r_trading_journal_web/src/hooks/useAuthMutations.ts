import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as api from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Change or set the user's password. Invalidates the auth profile cache
 * because `hasPassword` can flip from false to true on the initial-set path.
 */
export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: Parameters<typeof api.changePassword>[0]) =>
      api.changePassword(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.auth.profile });
    },
  });
}

/**
 * Revoke every other JWT for the acting user. The fresh token returned by
 * the backend MUST replace the stored one atomically — the previous token's
 * `iat` is now below the new `sessionsRevokedAt` watermark and any further
 * request with it returns 401.
 */
/**
 * Revoke every other JWT for the acting user. The fresh token returned by
 * the backend MUST replace the stored one atomically — the previous token's
 * `iat` is now below the new `sessionsRevokedAt` watermark and any further
 * request with it returns 401. Token rotation is the caller's responsibility
 * (route the response through `useAuthContext().rotateToken` so localStorage,
 * the api-module copy, and React state all update together).
 */
export function useSignOutOtherSessions() {
  return useMutation({
    mutationFn: (currentPassword: string) =>
      api.signOutOtherSessions(currentPassword),
  });
}

/**
 * Sign in / sign up via Google. Caller wires the returned token into the
 * auth context (the onboarding card uses `onLogin`).
 */
export function useGoogleSignIn() {
  return useMutation({
    mutationFn: (idToken: string) => api.googleSignIn(idToken),
  });
}

/** Link a Google account to the current user. Invalidates `auth.profile`. */
export function useGoogleLink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (idToken: string) => api.googleLink(idToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.auth.profile });
    },
  });
}

/** Unlink the Google account. Invalidates `auth.profile`. */
export function useGoogleUnlink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.googleUnlink(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.auth.profile });
    },
  });
}
