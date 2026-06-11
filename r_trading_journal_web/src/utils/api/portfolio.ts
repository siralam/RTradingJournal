import { NavHistory, PortfolioMetrics } from '../../types';
import { apiClient } from './client';
import {
  WireNavHistory,
  WirePortfolioMetrics,
  parseNavHistory,
  parsePortfolioMetrics,
} from './parsers';

/**
 * Aggregated portfolio metrics in the user's base currency. Matches
 * `PortfolioNavResponseDto` on the backend.
 */
export async function getPortfolioMetrics(): Promise<PortfolioMetrics> {
  const raw = await apiClient<WirePortfolioMetrics>('/portfolio/nav');
  return parsePortfolioMetrics(raw);
}

/**
 * Daily equity curve (NAV + cumulative NAV-identity P&L) in base currency,
 * inclusive UTC days `[from, to]`. Matches `NavHistoryResponseDto`.
 */
export async function getNavHistory(
  from: string,
  to: string,
): Promise<NavHistory> {
  const raw = await apiClient<WireNavHistory>('/portfolio/nav/history', {
    params: { from, to },
  });
  return parseNavHistory(raw);
}
