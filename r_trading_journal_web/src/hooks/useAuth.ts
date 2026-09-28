import { useState, useEffect, useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import * as api from '../utils/api';
import { consumeFreshLogin, markFreshLogin } from '../utils/devicePreferences';
import {
  isSameAccount,
  isSessionRefreshDue,
  refreshIntervalMs,
  SESSION_REFRESH_CHECK_MS,
} from '../utils/sessionRefresh';
import { ACCESS_TOKEN_KEY } from '../utils/storedSession';

export function useAuth() {
  const queryClient = useQueryClient();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);

  // When THIS tab last received a token from the server (browser clock).
  // `null` = the token came from localStorage, so its age is unknown.
  const lastRefreshedAtRef = useRef<number | null>(null);

  const isAuthenticated = !!accessToken;

  useEffect(() => {
    const storedToken = localStorage.getItem(ACCESS_TOKEN_KEY);
    if (storedToken) {
      api.setAccessToken(storedToken);
      setAccessToken(storedToken);
    }
    setIsCheckingSession(false);
  }, []);

  /**
   * Forget the session in this tab: token and cached data. The language and
   * theme stay as they are on this device — the signed-out front page has
   * its own switches for both, and it is almost always the same person.
   */
  const clearLocalSession = useCallback(() => {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    api.setAccessToken(null);
    setAccessToken(null);
    queryClient.clear();
    // A login whose settings never loaded must not carry over to the next
    // session (e.g. one another tab starts, which is not a login here).
    consumeFreshLogin();
  }, [queryClient]);

  useEffect(() => {
    api.onUnauthorized(clearLocalSession);
    return () => {
      api.onUnauthorized(null);
    };
  }, [clearLocalSession]);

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
    lastRefreshedAtRef.current = Date.now();
    localStorage.setItem(ACCESS_TOKEN_KEY, token);
    api.setAccessToken(token);
    setAccessToken(token);
  }, []);

  /**
   * Keep every open tab on the same session. localStorage is shared by all
   * tabs, and the browser fires `storage` in the OTHER tabs when one writes.
   *
   * - Token removed (signed out in another tab): sign out here too. Without
   *   this, a background tab's daily refresh would write a fresh token back
   *   and silently undo the sign-out.
   * - Token replaced by the same account (another tab refreshed, or signed in
   *   again): use it here too, so this tab never falls behind on an older
   *   token. It was just issued, so it counts as a refresh for this tab.
   * - Token replaced by a different account: use it and drop this tab's
   *   cached data, which belongs to the old account.
   */
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // `key === null` means localStorage.clear() in another tab.
      if (event.key !== ACCESS_TOKEN_KEY && event.key !== null) return;
      const stored = localStorage.getItem(ACCESS_TOKEN_KEY);
      const current = api.getAccessToken();
      if (stored === current) return;
      if (stored === null) {
        clearLocalSession();
        return;
      }
      if (!isSameAccount(stored, current)) queryClient.clear();
      lastRefreshedAtRef.current = Date.now();
      api.setAccessToken(stored);
      setAccessToken(stored);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [clearLocalSession, queryClient]);

  /**
   * Sliding session (ADR-34 amendment): while signed in, swap the token for a
   * fresh one on load and then about once a day, so an active user is never
   * signed out.
   *
   * Checks run on a timer AND when the tab becomes visible again, because
   * browsers pause timers in background tabs and on a sleeping laptop.
   *
   * Failure handling:
   *   - 401 (token revoked or expired): the apiClient's unauthorized handler
   *     signs the user out, same as any other request.
   *   - Anything else (network error, 429, 5xx during a deploy): ignored.
   *     The current token is still valid, and the next check tries again.
   */
  useEffect(() => {
    if (!accessToken) return;
    const intervalMs = refreshIntervalMs(accessToken);
    // Set by the cleanup when this tab's token changes (login, sign-out-
    // other-sessions, logout, a sync from another tab) while a refresh is
    // still in flight. The late answer belongs to the OLD token and must be
    // dropped.
    let stale = false;
    let inFlight = false;

    // Only the tab whose token is the one in localStorage may refresh it.
    // Otherwise another tab has already changed or removed it, and the
    // `storage` sync above will bring this tab up to date.
    const ownsStoredToken = () =>
      localStorage.getItem(ACCESS_TOKEN_KEY) === accessToken;

    const maybeRefresh = () => {
      if (
        inFlight ||
        !ownsStoredToken() ||
        !isSessionRefreshDue(lastRefreshedAtRef.current, Date.now(), intervalMs)
      )
        return;
      inFlight = true;
      api
        .refreshSession()
        .then((res) => {
          // Checked again at answer time: another tab may have signed out
          // or switched account while the request was on the way.
          if (!stale && ownsStoredToken()) rotateToken(res.accessToken);
        })
        .catch(() => {
          // See "Failure handling" above.
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') maybeRefresh();
    };

    maybeRefresh();
    const timer = window.setInterval(
      maybeRefresh,
      Math.min(SESSION_REFRESH_CHECK_MS, intervalMs),
    );
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stale = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
    // `rotateToken` is stable (useCallback with no deps).
  }, [accessToken, rotateToken]);

  const handleLogin = useCallback(
    (token: string) => {
      // Drop the previous user's cached queries so a switch-account login
      // does not briefly render stale metrics/positions from account A.
      queryClient.clear();
      // Lets the layout copy a language/theme picked while signed out to the
      // account, once its settings load (only for values it does not have).
      markFreshLogin();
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
    clearLocalSession();
  }, [clearLocalSession]);

  return {
    isAuthenticated,
    isCheckingSession,
    handleLogin,
    handleLogout,
    rotateToken,
  };
}
