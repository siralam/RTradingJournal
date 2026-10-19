import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const refreshSession = vi.fn();
// A tiny stand-in for the api module's in-memory token copy.
let apiToken: string | null = null;
vi.mock('../utils/api', () => ({
  setAccessToken: (t: string | null) => {
    apiToken = t;
  },
  getAccessToken: () => apiToken,
  onUnauthorized: vi.fn(),
  logout: vi.fn(() => Promise.resolve()),
  refreshSession: () => refreshSession() as unknown,
}));

import { useAuth } from './useAuth';
import { consumeFreshLogin } from '../utils/devicePreferences';
import {
  SESSION_REFRESH_CHECK_MS,
  SESSION_REFRESH_INTERVAL_MS,
} from '../utils/sessionRefresh';

let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

/** An unsigned JWT-shaped token; the hook only reads `sub`, `iat`, `exp`. */
function jwt(sub: string, n: number, lifeSec = 30 * 86400): string {
  const b64url = (o: unknown) =>
    btoa(JSON.stringify(o))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url({ sub, iat: n, exp: n + lifeSec })}.sig`;
}

/** A promise the test resolves by hand, to control when the server answers. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const answer = (accessToken: string) => ({ accessToken, user: { id: 'u1' } });

/** What the browser does in THIS tab when ANOTHER tab writes the token. */
function otherTabWrites(token: string | null) {
  if (token === null) localStorage.removeItem('accessToken');
  else localStorage.setItem('accessToken', token);
  window.dispatchEvent(new StorageEvent('storage', { key: 'accessToken' }));
}

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
};

const OLD = jwt('u1', 1);
const FRESH = jwt('u1', 2);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  apiToken = null;
  queryClient = new QueryClient();
  refreshSession.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

async function renderSignedIn(token = OLD) {
  localStorage.setItem('accessToken', token);
  const hook = renderHook(() => useAuth(), { wrapper });
  await act(async () => {});
  return hook;
}

describe('useAuth sliding session', () => {
  it('swaps a token loaded from localStorage for a fresh one', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    await renderSignedIn();

    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('accessToken')).toBe(FRESH);
  });

  it('does not call the server when signed out', async () => {
    renderHook(() => useAuth(), { wrapper });
    await act(async () => {
      vi.advanceTimersByTime(2 * SESSION_REFRESH_INTERVAL_MS);
    });
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('refreshes again only after a day has passed', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    await renderSignedIn();
    expect(refreshSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(SESSION_REFRESH_INTERVAL_MS - 1);
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(SESSION_REFRESH_CHECK_MS);
    });
    expect(refreshSession).toHaveBeenCalledTimes(2);
  });

  it('refreshes a short-lived token at half its life', async () => {
    const shortLived = jwt('u1', 1, 4 * 3600); // 4h token → refresh every 2h
    refreshSession.mockResolvedValue(answer(jwt('u1', 2, 4 * 3600)));
    await renderSignedIn(shortLived);
    expect(refreshSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(2 * 3600 * 1000);
    });
    expect(refreshSession).toHaveBeenCalledTimes(2);
  });

  it('checks again when the tab becomes visible', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    await renderSignedIn();
    expect(refreshSession).toHaveBeenCalledTimes(1);

    // A sleeping laptop: the clock jumps a day, but no timer has fired.
    vi.setSystemTime(Date.now() + SESSION_REFRESH_INTERVAL_MS);
    await act(async () => {
      setVisibility('visible');
    });
    expect(refreshSession).toHaveBeenCalledTimes(2);
  });

  it('sends only one request while a refresh is still on the way', async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValue(pending.promise);
    await renderSignedIn();

    await act(async () => {
      setVisibility('visible');
      setVisibility('visible');
    });
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the current token on a non-401 error and tries again later', async () => {
    const first = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValueOnce(first.promise);
    const { result } = await renderSignedIn();
    await act(async () => {
      first.reject(new Error('429 / 502 during deploy'));
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(localStorage.getItem('accessToken')).toBe(OLD);

    refreshSession.mockResolvedValue(answer(FRESH));
    await act(async () => {
      setVisibility('visible');
    });
    expect(refreshSession).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('accessToken')).toBe(FRESH);
  });

  it('drops a late answer that arrives after the user signed out', async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValue(pending.promise);
    const { result } = await renderSignedIn();

    act(() => result.current.handleLogout());
    await act(async () => {
      pending.resolve(answer(FRESH));
    });

    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem('accessToken')).toBeNull();
  });

  it('drops a late answer that arrives after the token was rotated in this tab', async () => {
    // e.g. "sign out other sessions" returned a new token meanwhile.
    const pending = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValue(pending.promise);
    const { result } = await renderSignedIn();

    const rotated = jwt('u1', 3);
    act(() => result.current.rotateToken(rotated));
    await act(async () => {
      pending.resolve(answer(FRESH));
    });

    expect(localStorage.getItem('accessToken')).toBe(rotated);
  });

  it('does not refresh right after a login (the token is brand new)', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(async () => {});
    act(() => result.current.handleLogin(jwt('u1', 5)));
    await act(async () => {});

    expect(refreshSession).not.toHaveBeenCalled();
  });
});

describe('useAuth across tabs', () => {
  it('signs out here when another tab signs out', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    const { result } = await renderSignedIn();

    await act(async () => {
      otherTabWrites(null);
    });

    expect(result.current.isAuthenticated).toBe(false);
  });

  it('never writes a token back after another tab signed out mid-refresh', async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValue(pending.promise);
    await renderSignedIn();

    // The other tab clears storage, and the answer lands before this tab
    // has handled the storage event.
    localStorage.removeItem('accessToken');
    await act(async () => {
      pending.resolve(answer(FRESH));
    });

    expect(localStorage.getItem('accessToken')).toBeNull();
  });

  it('adopts a token another tab refreshed, without refreshing itself', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    const { result } = await renderSignedIn();
    refreshSession.mockClear();
    const cached = { data: 1 };
    queryClient.setQueryData(['k'], cached);

    const fromOtherTab = jwt('u1', 9);
    await act(async () => {
      otherTabWrites(fromOtherTab);
    });

    expect(result.current.isAuthenticated).toBe(true);
    expect(apiToken).toBe(fromOtherTab);
    expect(refreshSession).not.toHaveBeenCalled();
    // Same account: cached data stays.
    expect(queryClient.getQueryData(['k'])).toBe(cached);
  });

  it('drops cached data when another tab signs in as a different account', async () => {
    refreshSession.mockResolvedValue(answer(FRESH));
    await renderSignedIn();
    queryClient.setQueryData(['k'], { data: 1 });

    const otherAccount = jwt('u2', 9);
    await act(async () => {
      otherTabWrites(otherAccount);
    });

    expect(apiToken).toBe(otherAccount);
    expect(queryClient.getQueryData(['k'])).toBeUndefined();
  });

  it('does not overwrite a token another tab wrote while its refresh was on the way', async () => {
    const pending = deferred<ReturnType<typeof answer>>();
    refreshSession.mockReturnValue(pending.promise);
    await renderSignedIn();

    const otherAccount = jwt('u2', 9);
    localStorage.setItem('accessToken', otherAccount);
    await act(async () => {
      pending.resolve(answer(FRESH));
    });

    expect(localStorage.getItem('accessToken')).toBe(otherAccount);
  });
});

describe('useAuth language and theme', () => {
  beforeEach(() => {
    // The start-up refresh stays on its way; these tests do not need it.
    refreshSession.mockReturnValue(new Promise(() => {}));
  });

  it('keeps the device language and theme after sign-out', async () => {
    const { result } = await renderSignedIn();
    localStorage.setItem('rtj.preferredLanguage', 'zh-TW');
    localStorage.setItem('rtj.theme', 'dark');
    document.documentElement.dataset.theme = 'dark';

    act(() => result.current.handleLogout());

    expect(localStorage.getItem('accessToken')).toBeNull();
    expect(localStorage.getItem('rtj.preferredLanguage')).toBe('zh-TW');
    expect(localStorage.getItem('rtj.theme')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    delete document.documentElement.dataset.theme;
  });

  it('marks a real login, but not a token refresh', async () => {
    consumeFreshLogin();
    const { result } = await renderSignedIn();
    // The start-up refresh of a stored token is not a login.
    expect(consumeFreshLogin()).toBe(false);

    // Nor is a token another tab wrote.
    act(() => otherTabWrites(jwt('u1', 7)));
    expect(consumeFreshLogin()).toBe(false);

    act(() => result.current.handleLogin(jwt('u2', 9)));
    expect(consumeFreshLogin()).toBe(true);
  });

  it('forgets an unused login at sign-out', async () => {
    const { result } = await renderSignedIn();
    act(() => result.current.handleLogin(jwt('u2', 9)));
    act(() => result.current.handleLogout());
    expect(consumeFreshLogin()).toBe(false);
  });
});
