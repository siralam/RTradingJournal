import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getBasketHistory, getNavHistory } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Daily equity curve of the whole portfolio `[from, to]` (inclusive UTC days)
 * in base currency — feeds the dashboard performance chart. `keepPreviousData`
 * keeps the old window on screen while a range switch refetches.
 */
export function useNavHistory(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.portfolio.navHistory({ from, to }),
    queryFn: () => getNavHistory(from, to),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * One tag's BASKET series `[from, to]` (ADR-46), drawn beside the portfolio
 * line. Disabled while `tag` is null.
 *
 * The previous data is kept ONLY while the tag stays the same (a range switch):
 * after a tag switch the old series belongs to a different tag, and showing it
 * under the new tag's name and colour would be wrong data. The server
 * recomputes a basket on every request, so the consumer should show a loading
 * state on `isFetching`, not only on the first-load `isPending`.
 */
export function useBasketHistory(from: string, to: string, tag: string | null) {
  return useQuery({
    queryKey: queryKeys.portfolio.basketHistory({ from, to, tag }),
    queryFn: () => {
      // Unreachable while `enabled` is false; narrows the type without a cast.
      if (tag === null)
        throw new Error('useBasketHistory called without a tag');
      return getBasketHistory(from, to, tag);
    },
    enabled: tag !== null,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3].tag === tag ? previous : undefined,
  });
}
