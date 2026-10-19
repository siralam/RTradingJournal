import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UserSettings } from '../types';

const updateUserSettings = vi.fn();
vi.mock('../utils/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/api')>();
  return {
    ApiError: actual.ApiError,
    updateUserSettings: (patch: unknown) =>
      updateUserSettings(patch) as unknown,
  };
});
const dialogError = vi.fn(() => Promise.resolve());
vi.mock('../components/DialogProvider', () => ({
  useDialog: () => ({ error: dialogError }),
}));

import { ApiError } from '../utils/api';
import { queryKeys } from './queryKeys';
import { useThemeToggle } from './useThemeToggle';

let queryClient: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

/** A promise the test settles by hand, to control when the server answers. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settings = (theme: UserSettings['theme']) =>
  ({ displayName: 'a', theme }) as unknown as UserSettings;

const htmlTheme = () => document.documentElement.dataset.theme;
const cachedTheme = () =>
  queryClient.getQueryData<UserSettings>(queryKeys.userSettings.all)?.theme;

beforeEach(() => {
  localStorage.clear();
  document.documentElement.dataset.theme = 'light';
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  updateUserSettings.mockReset();
  dialogError.mockClear();
});
afterEach(() => {
  delete document.documentElement.dataset.theme;
});

describe('useThemeToggle', () => {
  it('switches the page and the cache at once, before the server answers', async () => {
    queryClient.setQueryData(queryKeys.userSettings.all, settings(null));
    const save = deferred<UserSettings>();
    updateUserSettings.mockReturnValue(save.promise);
    const { result } = renderHook(() => useThemeToggle(), { wrapper });

    await act(async () => result.current.toggleTheme());

    expect(updateUserSettings).toHaveBeenCalledWith({ theme: 'dark' });
    expect(htmlTheme()).toBe('dark');
    expect(result.current.theme).toBe('dark');
    expect(cachedTheme()).toBe('dark');
    await act(async () => save.resolve(settings('dark')));
  });

  it('rolls back to the saved choice (including null) and shows an error when the save fails', async () => {
    queryClient.setQueryData(queryKeys.userSettings.all, settings(null));
    updateUserSettings.mockRejectedValue(new ApiError(500, 'boom'));
    const { result } = renderHook(() => useThemeToggle(), { wrapper });

    await act(async () => result.current.toggleTheme());

    expect(htmlTheme()).toBe('light');
    expect(localStorage.getItem('rtj.theme')).toBeNull();
    expect(cachedTheme()).toBeNull();
    expect(dialogError).toHaveBeenCalledTimes(1);
  });

  it('rolls back to what was on screen when settings never loaded', async () => {
    document.documentElement.dataset.theme = 'dark';
    updateUserSettings.mockRejectedValue(new ApiError(500, 'boom'));
    const { result } = renderHook(() => useThemeToggle(), { wrapper });

    await act(async () => result.current.toggleTheme());

    expect(htmlTheme()).toBe('dark');
    // Nothing was cached, so nothing is invented in the cache.
    expect(
      queryClient.getQueryData(queryKeys.userSettings.all),
    ).toBeUndefined();
  });

  it('does not cancel the first settings load (pages would render fallback values)', async () => {
    const cancel = vi.spyOn(queryClient, 'cancelQueries');
    updateUserSettings.mockResolvedValue(settings('dark'));
    const { result } = renderHook(() => useThemeToggle(), { wrapper });

    await act(async () => result.current.toggleTheme());

    expect(cancel).not.toHaveBeenCalled();
  });

  it('on 401 leaves the signed-out state alone: no rollback, no cache write, no dialog', async () => {
    queryClient.setQueryData(queryKeys.userSettings.all, settings('dark'));
    document.documentElement.dataset.theme = 'dark';
    const save = deferred<UserSettings>();
    updateUserSettings.mockReturnValue(save.promise);
    const { result } = renderHook(() => useThemeToggle(), { wrapper });
    await act(async () => result.current.toggleTheme());

    // What the API client's unauthorised handler does before throwing.
    queryClient.clear();
    document.documentElement.dataset.theme = 'light';
    localStorage.removeItem('rtj.theme');
    await act(async () => save.reject(new ApiError(401, 'Unauthorized')));

    expect(htmlTheme()).toBe('light');
    expect(localStorage.getItem('rtj.theme')).toBeNull();
    expect(
      queryClient.getQueryData(queryKeys.userSettings.all),
    ).toBeUndefined();
    expect(dialogError).not.toHaveBeenCalled();
  });

  it('an earlier click failing does not undo a later click that is still saving', async () => {
    queryClient.setQueryData(queryKeys.userSettings.all, settings('light'));
    const first = deferred<UserSettings>();
    const second = deferred<UserSettings>();
    updateUserSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useThemeToggle(), { wrapper });

    await act(async () => result.current.toggleTheme()); // → dark
    await act(async () => result.current.toggleTheme()); // → light
    expect(htmlTheme()).toBe('light');

    await act(async () => first.reject(new ApiError(500, 'boom')));
    expect(htmlTheme()).toBe('light');
    expect(invalidate).not.toHaveBeenCalled();

    await act(async () => second.resolve(settings('light')));
    expect(htmlTheme()).toBe('light');
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
