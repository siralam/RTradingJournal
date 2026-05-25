import { useState, useEffect } from 'react';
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
   */
  const rotateToken = (token: string) => {
    localStorage.setItem('accessToken', token);
    api.setAccessToken(token);
    setAccessToken(token);
  };

  const handleLogin = (token: string) => {
    // Drop the previous user's cached queries so a switch-account login
    // does not briefly render stale metrics/positions from account A.
    queryClient.clear();
    rotateToken(token);
  };

  const handleLogout = () => {
    localStorage.removeItem('accessToken');
    api.setAccessToken(null);
    setAccessToken(null);
    queryClient.clear();
    applyLanguagePreference(null);
  };

  return {
    isAuthenticated,
    isCheckingSession,
    handleLogin,
    handleLogout,
    rotateToken,
  };
}
