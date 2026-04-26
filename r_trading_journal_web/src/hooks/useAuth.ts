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

  const handleLogin = (token: string) => {
    localStorage.setItem('accessToken', token);
    setAccessToken(token);
  };

  const handleLogout = () => {
    localStorage.removeItem('accessToken');
    api.setAccessToken(null);
    setAccessToken(null);
    queryClient.clear();
    applyLanguagePreference(null);
  };

  return { isAuthenticated, isCheckingSession, handleLogin, handleLogout };
}
