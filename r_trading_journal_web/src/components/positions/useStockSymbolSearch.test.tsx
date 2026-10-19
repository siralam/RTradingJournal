import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import type {
  StockSymbolSearchMatch,
  StockSymbolSearchResponse,
} from '../../types';

const searchStockSymbols =
  vi.fn<(query: string) => Promise<StockSymbolSearchResponse>>();
vi.mock('../../utils/marketData', () => ({
  searchStockSymbols: (query: string) => searchStockSymbols(query),
}));

import { useStockSymbolSearch } from './useStockSymbolSearch';

const match = (
  canonicalSymbol: string,
  currency: string,
): StockSymbolSearchMatch => ({
  canonicalSymbol,
  displaySymbol: canonicalSymbol,
  description: `${canonicalSymbol} Inc`,
  exchange: { id: canonicalSymbol, exchangeCode: 'X', name: 'X', currency },
});

const found = (...matches: StockSymbolSearchMatch[]) => ({
  query: 'q',
  matches,
});

/** A promise the test settles by hand, to control when the server answers. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const onPick = vi.fn<(m: StockSymbolSearchMatch) => void>();

/** The hook, with the typed text held the way a form holds it. */
function renderSearch(initialTicker = '') {
  return renderHook(() => {
    const [ticker, setTicker] = useState(initialTicker);
    return {
      ticker,
      ...useStockSymbolSearch({ ticker, setTicker, onPick }),
    };
  });
}

/** Type a symbol, then leave the field. */
async function typeAndBlur(
  result: ReturnType<typeof renderSearch>['result'],
  text: string,
) {
  act(() => result.current.handleTickerChange(text));
  await act(async () => {
    result.current.handleTickerBlur();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useStockSymbolSearch', () => {
  it('searches on blur, upper-cases the symbol and picks the first exchange', async () => {
    const us = match('SHOP', 'USD');
    const ca = match('SHOP.TO', 'CAD');
    searchStockSymbols.mockResolvedValue(found(us, ca));
    const { result } = renderSearch();

    await typeAndBlur(result, ' shop ');

    await waitFor(() => expect(result.current.status).toBe('matched'));
    expect(searchStockSymbols).toHaveBeenCalledWith('SHOP');
    expect(result.current.ticker).toBe('SHOP');
    expect(result.current.matches).toEqual([us, ca]);
    expect(result.current.selected).toBe(us);
    // The automatic pick is a pick too (the form reads its currency from it).
    expect(onPick).toHaveBeenCalledExactlyOnceWith(us);
  });

  it('tells the caller about a pick the user makes', async () => {
    const us = match('SHOP', 'USD');
    const ca = match('SHOP.TO', 'CAD');
    searchStockSymbols.mockResolvedValue(found(us, ca));
    const { result } = renderSearch();
    await typeAndBlur(result, 'SHOP');
    await waitFor(() => expect(result.current.status).toBe('matched'));

    act(() => result.current.pick(ca));

    expect(result.current.selected).toBe(ca);
    expect(onPick).toHaveBeenLastCalledWith(ca);
  });

  it('does not search an empty field, or the same symbol twice', async () => {
    searchStockSymbols.mockResolvedValue(found(match('AAPL', 'USD')));
    const { result } = renderSearch();

    await typeAndBlur(result, '   ');
    expect(searchStockSymbols).not.toHaveBeenCalled();

    await typeAndBlur(result, 'AAPL');
    await waitFor(() => expect(result.current.status).toBe('matched'));
    await act(async () => {
      result.current.handleTickerBlur();
      await Promise.resolve();
    });
    expect(searchStockSymbols).toHaveBeenCalledTimes(1);
  });

  it('reports "no matches" and "unsupported currency" as different results', async () => {
    const { result } = renderSearch();

    searchStockSymbols.mockResolvedValue(found());
    await typeAndBlur(result, 'NOPE');
    await waitFor(() => expect(result.current.status).toBe('no-matches'));

    // Listed, but only in a currency the app cannot hold.
    searchStockSymbols.mockResolvedValue(found(match('XYZ.ZZ', 'ZZZ')));
    await typeAndBlur(result, 'XYZ');
    await waitFor(() =>
      expect(result.current.status).toBe('unsupported-currency'),
    );
    expect(result.current.selected).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('drops the result and the pick when a different symbol is typed', async () => {
    searchStockSymbols.mockResolvedValue(found(match('AAPL', 'USD')));
    const { result } = renderSearch();
    await typeAndBlur(result, 'AAPL');
    await waitFor(() => expect(result.current.status).toBe('matched'));

    // Same symbol in another letter case: still the same search.
    act(() => result.current.handleTickerChange('aapl'));
    expect(result.current.status).toBe('matched');

    act(() => result.current.handleTickerChange('AAPLX'));
    expect(result.current.status).toBe('idle');
    expect(result.current.matches).toEqual([]);
    expect(result.current.selected).toBeNull();
  });

  it('ignores an answer that arrives after a newer search', async () => {
    const slow = deferred<StockSymbolSearchResponse>();
    const fast = deferred<StockSymbolSearchResponse>();
    searchStockSymbols
      .mockReturnValueOnce(slow.promise)
      .mockReturnValueOnce(fast.promise);
    const { result } = renderSearch();

    await typeAndBlur(result, 'AAA');
    await typeAndBlur(result, 'BBB');
    const bbb = match('BBB', 'USD');
    await act(async () => {
      fast.resolve(found(bbb));
      await Promise.resolve();
    });
    await act(async () => {
      slow.resolve(found(match('AAA', 'USD')));
      await Promise.resolve();
    });

    expect(result.current.selected).toBe(bbb);
    expect(onPick).toHaveBeenCalledExactlyOnceWith(bbb);
  });

  it('does not ask twice for a symbol whose search is still on its way', async () => {
    // Enter starts the search, then leaving the field would start it again.
    const pending = deferred<StockSymbolSearchResponse>();
    searchStockSymbols.mockReturnValueOnce(pending.promise);
    const { result } = renderSearch();
    await typeAndBlur(result, 'AAPL');

    await act(async () => {
      result.current.handleTickerBlur();
      await Promise.resolve();
    });

    expect(searchStockSymbols).toHaveBeenCalledTimes(1);
  });

  it('drops a search on its way when a different symbol is typed', async () => {
    // Otherwise its answer would pick an exchange for text no longer shown.
    const pending = deferred<StockSymbolSearchResponse>();
    searchStockSymbols.mockReturnValueOnce(pending.promise);
    const { result } = renderSearch();
    await typeAndBlur(result, 'AAPL');

    act(() => result.current.handleTickerChange('MSFT'));
    await act(async () => {
      pending.resolve(found(match('AAPL', 'USD')));
      await Promise.resolve();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.selected).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('tells the LATEST onPick about an answer that arrives late', async () => {
    const pending = deferred<StockSymbolSearchResponse>();
    searchStockSymbols.mockReturnValueOnce(pending.promise);
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(
      ({ onPick: pickHandler }) => {
        const [ticker, setTicker] = useState('');
        return useStockSymbolSearch({ ticker, setTicker, onPick: pickHandler });
      },
      { initialProps: { onPick: first } },
    );
    act(() => result.current.handleTickerChange('AAPL'));
    await act(async () => {
      result.current.handleTickerBlur();
      await Promise.resolve();
    });

    rerender({ onPick: latest });
    await act(async () => {
      pending.resolve(found(match('AAPL', 'USD')));
      await Promise.resolve();
    });

    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after a reset', async () => {
    const pending = deferred<StockSymbolSearchResponse>();
    searchStockSymbols.mockReturnValueOnce(pending.promise);
    const { result } = renderSearch();
    await typeAndBlur(result, 'AAPL');
    expect(result.current.status).toBe('searching');

    act(() => result.current.reset());
    await act(async () => {
      pending.resolve(found(match('AAPL', 'USD')));
      await Promise.resolve();
    });

    expect(result.current.status).toBe('idle');
    expect(result.current.selected).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('reports a failed search and can search again', async () => {
    searchStockSymbols.mockRejectedValueOnce(new Error('rate limited'));
    const { result } = renderSearch();
    await typeAndBlur(result, 'AAPL');
    await waitFor(() => expect(result.current.status).toBe('error'));

    const aapl = match('AAPL', 'USD');
    searchStockSymbols.mockResolvedValue(found(aapl));
    await act(async () => {
      result.current.retry();
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.status).toBe('matched'));
    expect(result.current.selected).toBe(aapl);
  });
});
