import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { getBatchPrices, getFXRates, fetchAllCoins } from '../utils/marketData';
import { queryKeys } from './queryKeys';

export function useBatchPrices(
  tickers: Array<{
    assetType: 'STOCK' | 'CRYPTO';
    ticker: string;
    coinGeckoId?: string;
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

/**
 * Fetches the full CoinGecko coin list once per session (7-day stale time matches Redis TTL).
 * Used by CryptoCoinSearch for client-side filtering.
 */
export function useCoins() {
  return useQuery({
    queryKey: ['coins'],
    queryFn: fetchAllCoins,
    staleTime: 7 * 24 * 60 * 60 * 1000,
  });
}

export function useFXRates(baseCurrency: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.fxRates.byBase(baseCurrency),
    queryFn: () => getFXRates(baseCurrency),
    enabled,
    staleTime: 10 * 60 * 1000,
    retry: 2,
  });
}
