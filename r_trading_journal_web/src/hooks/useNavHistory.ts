import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getNavHistory } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Daily equity curve `[from, to]` (inclusive UTC days) in base currency —
 * feeds the dashboard performance chart. `keepPreviousData` keeps the old
 * window on screen while a range/timeframe switch refetches.
 */
export function useNavHistory(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.portfolio.navHistory({ from, to }),
    queryFn: () => getNavHistory(from, to),
    enabled,
    placeholderData: keepPreviousData,
  });
}
