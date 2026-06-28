import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getNavHistory } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Daily equity curve `[from, to]` (inclusive UTC days) in base currency —
 * feeds the dashboard performance chart. `keepPreviousData` keeps the old
 * window on screen while a range/timeframe/tag switch refetches.
 *
 * `tag` (a tag id) switches to that tag's BASKET time-weighted series; null /
 * omitted is the whole portfolio. The basket recompute is heavier server-side,
 * so the consumer should surface a loading state on `isFetching`, not only the
 * first-load `isPending` (keepPreviousData keeps the stale line on screen).
 */
export function useNavHistory(
  from: string,
  to: string,
  tag?: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.portfolio.navHistory({ from, to, tag: tag ?? null }),
    queryFn: () => getNavHistory(from, to, tag),
    enabled,
    placeholderData: keepPreviousData,
  });
}
