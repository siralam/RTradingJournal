import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n';
import { reportShownLocation } from '../routes/pageLoading';
import {
  PAGE_LOADING_BAR_DELAY_MS,
  PageLoadingBar,
  type RouterLocationSource,
} from './PageLoadingBar';

/** A router stand-in whose location the test moves by hand. */
function fakeRouter(key: string) {
  const listeners = new Set<() => void>();
  const router: RouterLocationSource & { go(key: string): void } = {
    state: { location: { key } },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    go(next) {
      router.state = { location: { key: next } };
      listeners.forEach((l) => l());
    },
  };
  return router;
}

const wait = (ms: number) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  reportShownLocation('home');
});
afterEach(() => vi.useRealTimers());

describe('PageLoadingBar', () => {
  it('shows nothing while the wanted page is the one on screen', async () => {
    render(<PageLoadingBar router={fakeRouter('home')} />);
    await wait(1_000);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows nothing when the next page is drawn quickly', async () => {
    const router = fakeRouter('home');
    render(<PageLoadingBar router={router} />);
    act(() => router.go('positions'));
    await wait(PAGE_LOADING_BAR_DELAY_MS - 1);
    act(() => reportShownLocation('positions'));
    await wait(1_000);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows a labelled bar while the next page waits, and hides it once drawn', async () => {
    const router = fakeRouter('home');
    render(<PageLoadingBar router={router} />);
    act(() => router.go('transactions'));
    await wait(PAGE_LOADING_BAR_DELAY_MS);
    expect(
      screen.getByRole('progressbar', { name: 'Loading...' }),
    ).toBeInTheDocument();

    // The visitor changes their mind: a page that shows at once hides it.
    act(() => router.go('positions'));
    act(() => reportShownLocation('positions'));
    expect(screen.queryByRole('progressbar')).toBeNull();

    // The next wait gets the same delay again (it does not show at once).
    act(() => router.go('cashflows'));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});
