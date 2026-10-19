import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getPortfolioMetrics } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Server-aggregated portfolio metrics (NAV / cashBalance / marketExposure /
 * totalPnl / XIRR), all in the user's base currency.
 *
 * Replaces the legacy client-side `calculatePortfolioMetrics` pipeline.
 */
export function usePortfolioMetrics(enabled = true) {
  return useQuery({
    queryKey: queryKeys.portfolio.metrics,
    queryFn: getPortfolioMetrics,
    enabled,
    placeholderData: keepPreviousData,
  });
}
