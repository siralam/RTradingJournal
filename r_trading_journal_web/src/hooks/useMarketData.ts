import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  getBatchPrices,
  fetchAllCoins,
  getFXRates,
  getStockTicker,
  getCryptoTicker,
} from '../utils/marketData';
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

interface QuoteOptions {
  /**
   * Ask again this often while the screen stays open (the browser pauses it
   * in a background tab). Leave out for a one-time lookup. For a screen whose
   * result is worked out FROM the price, so the price must not get old.
   */
  refetchIntervalMs?: number;
}

/**
 * Live single-stock quote for an interactive lookup (e.g. the Add Position
 * dialog estimate). Keyed by the canonical symbol so picking a different
 * exchange refetches the right listing's price. Pass `null` while no symbol is
 * selected. `retry: 0` — the dominant failures here are 503s (rate-limited or
 * not-yet-cached), which an immediate retry can't fix and only adds upstream
 * pressure; failing fast to the honest "unavailable" hint is the better UX.
 */
export function useStockQuote(
  symbol: string | null,
  enabled = true,
  options: QuoteOptions = {},
) {
  return useQuery({
    queryKey: queryKeys.ticker.stock(symbol ?? ''),
    queryFn: () => getStockTicker(symbol as string),
    enabled: enabled && !!symbol,
    staleTime: 60 * 1000,
    retry: 0,
    refetchInterval: options.refetchIntervalMs,
  });
}

/**
 * Live single-crypto quote for an interactive lookup. Requires both the ticker
 * and the internal `cryptoAssetId` (crypto tickers are not globally unique).
 */
export function useCryptoQuote(
  ticker: string | null,
  cryptoAssetId: string | null,
  enabled = true,
  options: QuoteOptions = {},
) {
  return useQuery({
    queryKey: queryKeys.ticker.crypto(ticker ?? '', cryptoAssetId ?? ''),
    queryFn: () => getCryptoTicker(ticker as string, cryptoAssetId as string),
    enabled: enabled && !!ticker && !!cryptoAssetId,
    staleTime: 60 * 1000,
    retry: 0,
    refetchInterval: options.refetchIntervalMs,
  });
}

/**
 * Fetches the backend-ranked crypto asset list for client-side filtering.
 * Backend refreshes the Redis-backed selector list daily.
 */
export function useCoins() {
  return useQuery({
    queryKey: queryKeys.coins,
    queryFn: fetchAllCoins,
    staleTime: 24 * 60 * 60 * 1000,
  });
}
