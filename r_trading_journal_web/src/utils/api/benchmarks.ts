import { BenchmarkHistorySeries } from '../../types';
import { apiClient } from './client';
import { WireBenchmarkHistory, parseBenchmarkHistory } from './parsers';

/**
 * Daily close series for whitelisted benchmark symbols over the inclusive
 * UTC-day window `[from, to]`, served from the backend's backfilled history
 * store (`GET /market/benchmark-history` — see API_CONTRACTS.md). Series come
 * back in request order; gap days are absent points, never fabricated.
 */
export async function getBenchmarkHistory(
  symbols: readonly string[],
  from: string,
  to: string,
): Promise<BenchmarkHistorySeries[]> {
  const raw = await apiClient<WireBenchmarkHistory>(
    '/market/benchmark-history',
    { params: { symbols: symbols.join(','), from, to } },
  );
  return parseBenchmarkHistory(raw);
}
