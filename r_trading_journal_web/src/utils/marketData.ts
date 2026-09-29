// ============================================================================
// MARKET DATA API - NestJS Backend
// ============================================================================

import { apiClient } from './api/client';
import type { StockSymbolSearchResponse } from '../types';

// Response types
//
// Money/quantity fields cross the wire as decimal STRINGS (convention #9), and
// the backend sends `null` (never a fabricated 0) when a field is genuinely
// absent — so parse with `new Decimal(...)` and guard the nulls.
export interface StockTickerData {
  ticker: string;
  assetType: 'STOCK';
  open: string | null;
  high: string | null;
  low: string | null;
  price: string | null;
  volume: number | null;
  latestTradingDay: string | null;
  previousClose: string | null;
  change: string | null;
  // Decimal-string FRACTION ("0.0095" = 0.95%), null when unavailable.
  changePercent: string | null;
}

export interface CryptoTickerData {
  ticker: string;
  assetType: 'CRYPTO';
  name: string | null;
  price: string | null;
  bidPrice: string | null;
  askPrice: string | null;
  lastRefreshed: string | null;
  // Decimal-string FRACTION (trailing-24h), null when unavailable.
  changePercent: string | null;
}

export interface SymbolInfo {
  ticker: string;
  exchange: string | null;
  currency: string | null;
}

export interface FXRateResponse {
  base: string;
  rates: Record<string, number>;
}

export interface CoinListEntry {
  id: string;
  symbol: string; // Uppercase, e.g. "BTC"
  name: string; // Full name, e.g. "Bitcoin"
  marketCapRank: number | null;
  imageUrl: string | null;
}

/** How a coin is named in the coin list and on its picked button: "BTC (Bitcoin)". */
export const coinLabel = (coin: CoinListEntry) =>
  `${coin.symbol.toUpperCase()} (${coin.name})`;

/**
 * Get exchange and currency info for a stock ticker (cached via Redis on backend)
 */
export async function getSymbolInfo(ticker: string): Promise<SymbolInfo> {
  return apiClient<SymbolInfo>(`/market/exchange/${ticker.toUpperCase()}`);
}

/**
 * Search Finnhub for stock symbols. Backend filters to common stocks whose
 * suffix maps to a known exchange. Throws on rate-limit / network error.
 */
export async function searchStockSymbols(
  query: string,
): Promise<StockSymbolSearchResponse> {
  return apiClient<StockSymbolSearchResponse>(`/market/stock-search`, {
    params: { q: query },
  });
}

/**
 * Get stock ticker data
 */
export async function getStockTicker(ticker: string): Promise<StockTickerData> {
  return apiClient<StockTickerData>(
    `/market/ticker/stock/${ticker.toUpperCase()}`,
  );
}

/**
 * Get crypto ticker data
 */
export async function getCryptoTicker(
  ticker: string,
  cryptoAssetId: string,
): Promise<CryptoTickerData> {
  return apiClient<CryptoTickerData>(
    `/market/ticker/crypto/${ticker.toUpperCase()}`,
    {
      params: { cryptoAssetId },
    },
  );
}

/**
 * Get prices for multiple tickers
 */
export async function getBatchPrices(
  tickers: Array<{
    assetType: 'STOCK' | 'CRYPTO';
    ticker: string;
    cryptoAssetId?: string;
  }>,
): Promise<Record<string, number>> {
  return apiClient<Record<string, number>>(`/market/batch`, {
    method: 'POST',
    body: { tickers },
  });
}

/**
 * Get FX rates for all currencies relative to a base currency.
 * Rates use "multiply to convert" convention: amount * rates[currency] = amount in base currency.
 */
export async function getFXRates(
  baseCurrency: string,
): Promise<FXRateResponse> {
  return apiClient<FXRateResponse>(`/market/fx-rates`, {
    params: { base: baseCurrency.toUpperCase() },
  });
}

/**
 * Fetch the internal crypto asset list for client-side search.
 * Backend serves a Redis-cached market-cap ranked list.
 */
export async function fetchAllCoins(): Promise<CoinListEntry[]> {
  return apiClient<CoinListEntry[]>(`/market/coins`);
}
