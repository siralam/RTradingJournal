import { useEffect, useRef, useState } from 'react';
import type { StockSymbolSearchMatch } from '../../types';
import { searchStockSymbols } from '../../utils/marketData';
import { filterSupportedExchanges } from './addPosition.utils';

export type StockSymbolSearchStatus =
  | 'idle'
  | 'searching'
  | 'matched'
  | 'no-matches'
  | 'unsupported-currency'
  | 'error';

/**
 * Looks up the exchanges a typed stock symbol is listed on, and holds which
 * one is picked. Goes with `StockSymbolField` + `ExchangeMatchList`.
 *
 * The rules, kept in ONE place so every screen that lets a user pick a stock
 * behaves the same:
 *  - the search runs when the symbol field loses focus, not on each key;
 *  - the first exchange we support is picked at once;
 *  - typing a different symbol drops the old result and the old pick;
 *  - an answer that arrives after a newer search (or a reset) is ignored.
 *
 * The typed text belongs to the caller (`ticker` / `setTicker`), because a
 * form may share that field with other asset types. `onPick` is called for
 * every pick: the automatic first one and each one the user makes.
 */
export function useStockSymbolSearch({
  ticker,
  setTicker,
  onPick,
}: {
  ticker: string;
  setTicker: (next: string) => void;
  onPick?: (match: StockSymbolSearchMatch) => void;
}) {
  const [status, setStatus] = useState<StockSymbolSearchStatus>('idle');
  const [matches, setMatches] = useState<StockSymbolSearchMatch[]>([]);
  const [selected, setSelected] = useState<StockSymbolSearchMatch | null>(null);
  const [showAll, setShowAll] = useState(false);
  const lastSearchedSymbol = useRef('');
  // The symbol of the search still on its way (so Enter followed by leaving
  // the field does not ask the server twice).
  const searchingSymbol = useRef('');
  // Goes up by one for each search and each reset. An answer whose number is
  // no longer the latest is thrown away, so quick blur-focus-blur cannot let
  // an old answer replace a newer pick.
  const searchGeneration = useRef(0);
  // A search can finish many renders after it started, so it must call the
  // caller's latest `onPick`, not the one from the render that started it.
  const onPickRef = useRef(onPick);
  useEffect(() => {
    onPickRef.current = onPick;
  });

  const pick = (match: StockSymbolSearchMatch) => {
    setSelected(match);
    onPickRef.current?.(match);
  };

  const runSearch = async (symbol: string) => {
    const generation = ++searchGeneration.current;
    searchingSymbol.current = symbol.toUpperCase();
    setStatus('searching');
    setMatches([]);
    setSelected(null);
    setShowAll(false);
    try {
      const response = await searchStockSymbols(symbol);
      if (generation !== searchGeneration.current) return;
      searchingSymbol.current = '';
      lastSearchedSymbol.current = symbol.toUpperCase();
      if (response.matches.length === 0) {
        setStatus('no-matches');
        return;
      }
      const supported = filterSupportedExchanges(response.matches);
      if (supported.length === 0) {
        // The symbol exists, but every listing is priced in a currency we
        // do not support. That is not the same as "ticker not found".
        setStatus('unsupported-currency');
        return;
      }
      setMatches(supported);
      setStatus('matched');
      pick(supported[0]);
    } catch {
      if (generation !== searchGeneration.current) return;
      searchingSymbol.current = '';
      setStatus('error');
    }
  };

  /** Forget the search: its result, its pick, and any answer still on its way. */
  const reset = () => {
    searchGeneration.current++;
    lastSearchedSymbol.current = '';
    searchingSymbol.current = '';
    setStatus('idle');
    setMatches([]);
    setSelected(null);
    setShowAll(false);
  };

  const handleTickerChange = (next: string) => {
    setTicker(next);
    // Typing after a search makes its result stale.
    const searched = lastSearchedSymbol.current || searchingSymbol.current;
    if (searched && next.toUpperCase() !== searched) reset();
  };

  const handleTickerBlur = () => {
    const trimmed = ticker.trim();
    if (!trimmed) return;
    const upper = trimmed.toUpperCase();
    if (upper !== ticker) setTicker(upper);
    if (upper === lastSearchedSymbol.current) return;
    if (upper === searchingSymbol.current) return;
    void runSearch(upper);
  };

  /** Search the typed symbol again (after a failed search). */
  const retry = () => {
    const trimmed = ticker.trim();
    if (trimmed) void runSearch(trimmed);
  };

  return {
    status,
    matches,
    selected,
    pick,
    showAll,
    setShowAll,
    handleTickerChange,
    handleTickerBlur,
    retry,
    reset,
  };
}
