import { useState, useEffect, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '../utils/api';
import { applyLanguagePreference } from '../utils/language';

export function useAuth() {
  const queryClient = useQueryClient();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);

  const isAuthenticated = !!accessToken;

  useEffect(() => {
    const storedToken = localStorage.getItem('accessToken');
    if (storedToken) {
      api.setAccessToken(storedToken);
      setAccessToken(storedToken);
    }
    setIsCheckingSession(false);
  }, []);

  useEffect(() => {
    api.onUnauthorized(() => {
      localStorage.removeItem('accessToken');
      api.setAccessToken(null);
      setAccessToken(null);
      queryClient.clear();
      applyLanguagePreference(null);
    });
    return () => {
      api.onUnauthorized(null);
    };
  }, [queryClient]);

  /**
   * Single source of truth for "the access token just changed". Updates the
   * three places that hold the token — localStorage, the api-module's in-
   * memory copy, and React state — so consumers reading any one of them see
   * the fresh value. Used for both initial sign-in (`handleLogin`) and mid-
   * session rotation (change-password re-login, sign-out-other-sessions).
   *
   * Wrapped in `useCallback` so consumers that depend on its identity
   * (notably the OnboardingCard SuccessScreen's deferred-onLogin effect)
   * don't re-fire on every parent re-render.
   */
  const rotateToken = useCallback((token: string) => {
    localStorage.setItem('accessToken', token);
    api.setAccessToken(token);
    setAccessToken(token);
  }, []);

  const handleLogin = useCallback(
    (token: string) => {
      // Drop the previous user's cached queries so a switch-account login
      // does not briefly render stale metrics/positions from account A.
      queryClient.clear();
      rotateToken(token);
    },
    [queryClient, rotateToken],
  );

  const handleLogout = useCallback(() => {
    // Fire-and-forget the server-side revoke. apiClient reads the bearer
    // token synchronously when building headers (verified — async function
    // bodies run synchronously up to the first await), so the request
    // carries the live token even though the local clear below runs in
    // the same tick. Transient backend failures must not block local
    // sign-out — that's why the promise is voided + caught.
    void api.logout().catch(() => {});
    localStorage.removeItem('accessToken');
    api.setAccessToken(null);
    setAccessToken(null);
    queryClient.clear();
    applyLanguagePreference(null);
  }, [queryClient]);

  return {
    isAuthenticated,
    isCheckingSession,
    handleLogin,
    handleLogout,
    rotateToken,
  };
}
