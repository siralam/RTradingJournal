import { PortfolioMetrics } from '../../types';
import { apiClient } from './client';
import { WirePortfolioMetrics, parsePortfolioMetrics } from './parsers';

/**
 * Aggregated portfolio metrics in the user's base currency. Matches
 * `PortfolioNavResponseDto` on the backend.
 */
export async function getPortfolioMetrics(): Promise<PortfolioMetrics> {
  const raw = await apiClient<WirePortfolioMetrics>('/portfolio/nav');
  return parsePortfolioMetrics(raw);
}
