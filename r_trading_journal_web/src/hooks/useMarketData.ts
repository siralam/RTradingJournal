import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getBatchPrices, fetchAllCoins, getFXRates } from '../utils/marketData';
import { queryKeys } from './queryKeys';

export function useBatchPrices(
  tickers: Array<{
    assetType: 'STOCK' | 'CRYPTO';
    ticker: string;
    cryptoAssetId?: string;
  }>,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.batchPrices.byTickers(tickers),
    queryFn: () => getBatchPrices(tickers),
    enabled: enabled && tickers.length > 0,
    staleTime: 2 * 60 * 1000,
    // Keep previous prices visible while the new batch (with the added ticker) is being fetched,
    // preventing all positions from briefly showing price 0 on each ticker-set change.
    placeholderData: keepPreviousData,
  });
}

export function useFxRates(baseCurrency: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.fxRates.byBase(baseCurrency),
    queryFn: () => getFXRates(baseCurrency),
    enabled: enabled && !!baseCurrency,
    // Backend Redis TTL is 15 min; re-fetching at 5 min keeps display rates
    // reasonably fresh while still hitting the Redis cache on the server side.
    // The FxRate DB table (used for server-side sort order) only updates on
    // Redis cache miss, so sort order may lag display by up to 15 min.
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Fetches the backend-ranked crypto asset list for client-side filtering.
 * Backend refreshes the Redis-backed selector list daily.
 */
export function useCoins() {
  return useQuery({
    queryKey: ['coins'],
    queryFn: fetchAllCoins,
    staleTime: 24 * 60 * 60 * 1000,
  });
}
