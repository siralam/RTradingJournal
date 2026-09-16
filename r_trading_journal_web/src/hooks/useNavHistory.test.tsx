import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Decimal } from '../utils/decimal';
import type { BasketHistory } from '../types';

let resolveFor: Record<string, (v: BasketHistory) => void> = {};
const getBasketHistory = vi.fn(
  (_from: string, _to: string, tag: string) =>
    new Promise<BasketHistory>((resolve) => {
      resolveFor[tag] = resolve;
    }),
);

const getNavHistory = vi.fn(() =>
  Promise.resolve({
    data: [{ date: '2026-01-02', nav: new Decimal(1), pnl: new Decimal(0) }],
    pending: [],
  }),
);

vi.mock('../utils/api', () => ({
  getNavHistory: () => getNavHistory(),
  getBasketHistory: (from: string, to: string, tag: string) =>
    getBasketHistory(from, to, tag),
}));

import { useBasketHistory, useNavHistory } from './useNavHistory';

const series = (nav: number): BasketHistory => ({
  data: [
    {
      date: '2026-01-02',
      nav: new Decimal(nav),
      pnl: new Decimal(0),
      openedExposureToDate: new Decimal(nav),
    },
  ],
  pending: [],
});

function setup(initial: { from: string; tag: string | null }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ from, tag }: { from: string; tag: string | null }) =>
      useBasketHistory(from, '2026-02-01', tag),
    { wrapper, initialProps: initial },
  );
}

beforeEach(() => {
  resolveFor = {};
  getBasketHistory.mockClear();
  getNavHistory.mockClear();
});

describe('useBasketHistory', () => {
  it('never shows the previous tag’s series after a tag switch', async () => {
    const { result, rerender } = setup({ from: '2026-01-01', tag: 'A' });
    resolveFor.A(series(111));
    await waitFor(() => expect(result.current.data).toBeDefined());

    rerender({ from: '2026-01-01', tag: 'B' });
    // While B loads there is NO data — not A's line under B's name.
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(getBasketHistory).toHaveBeenCalledTimes(2));
  });

  it('keeps the same tag’s series on screen while only the range changes', async () => {
    const { result, rerender } = setup({ from: '2026-01-01', tag: 'A' });
    resolveFor.A(series(111));
    await waitFor(() => expect(result.current.data).toBeDefined());

    rerender({ from: '2025-12-01', tag: 'A' });
    expect(result.current.isPlaceholderData).toBe(true);
    expect(result.current.data?.data[0].nav.toFixed()).toBe('111');
  });

  it('does not fetch and holds no data when no tag is picked (including after clearing one)', async () => {
    const { result, rerender } = setup({ from: '2026-01-01', tag: 'A' });
    resolveFor.A(series(111));
    await waitFor(() => expect(result.current.data).toBeDefined());

    rerender({ from: '2026-01-01', tag: null });
    expect(result.current.data).toBeUndefined();
    expect(getBasketHistory).toHaveBeenCalledTimes(1);
  });

  it('with no tag, never takes over the portfolio query (separate cache entries)', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    // The chart mounts both hooks; the basket one is disabled (no tag).
    const { result } = renderHook(
      () => ({
        nav: useNavHistory('2026-01-01', '2026-02-01'),
        basket: useBasketHistory('2026-01-01', '2026-02-01', null),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.nav.isSuccess).toBe(true));

    // An edit elsewhere invalidates every nav-history series.
    await client.invalidateQueries({ queryKey: ['portfolio', 'navHistory'] });
    await waitFor(() => expect(getNavHistory).toHaveBeenCalledTimes(2));
    expect(result.current.nav.isError).toBe(false);
    expect(result.current.basket.data).toBeUndefined();
    expect(getBasketHistory).not.toHaveBeenCalled();
  });
});
