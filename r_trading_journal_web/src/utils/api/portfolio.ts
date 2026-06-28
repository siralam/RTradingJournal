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
 *
 * Pass `tag` (a tag id) to get that tag's BASKET time-weighted series instead
 * of the whole portfolio — same wire shape, but `nav` is the basket market
 * value and the return is price+FX (net of fees). Omit / null for the whole
 * portfolio.
 */
export async function getNavHistory(
  from: string,
  to: string,
  tag?: string | null,
): Promise<NavHistory> {
  const params: Record<string, string> = { from, to };
  if (tag) params.tag = tag;
  const raw = await apiClient<WireNavHistory>('/portfolio/nav/history', {
    params,
  });
  return parseNavHistory(raw);
}
