import { createContext, useContext } from 'react';

export interface AuthContextValue {
  isAuthenticated: boolean;
  handleLogin: (token: string) => void;
  handleLogout: () => void;
  /**
   * Replace the access token mid-session (change-password re-login, sign-out-
   * other-sessions). Updates localStorage, the api-module copy, and React
   * state atomically — consumers reading any of those see the fresh value.
   */
  rotateToken: (token: string) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthContext must be used within AuthContext.Provider');
  }
  return ctx;
}
