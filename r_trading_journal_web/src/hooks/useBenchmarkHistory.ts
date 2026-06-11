import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { getBenchmarkHistory } from '../utils/api';
import { queryKeys } from './queryKeys';

/**
 * Backfilled benchmark close series for the performance chart. Symbols are
 * uppercased (the response keys series by the UPPERCASED symbol — keep the
 * request, the cache key, and row lookups on one casing), deduped, and
 * sorted (the response is per-symbol, selection order is purely a UI
 * slot-color concern), so reordering a selection never refetches.
 *
 * Disabled (and `null` data) while `symbols` is empty — the chart simply has
 * no benchmark lines.
 */
export function useBenchmarkHistory(
  symbols: readonly string[],
  from: string,
  to: string,
  enabled = true,
) {
  const sorted = [...new Set(symbols.map((s) => s.toUpperCase()))].sort();
  return useQuery({
    queryKey: queryKeys.benchmarkHistory.byWindow({
      symbols: sorted,
      from,
      to,
    }),
    queryFn: () => getBenchmarkHistory(sorted, from, to),
    enabled: enabled && sorted.length > 0,
    placeholderData: keepPreviousData,
  });
}
