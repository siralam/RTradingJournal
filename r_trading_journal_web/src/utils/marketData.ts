// ============================================================================
// MARKET DATA API - NestJS Backend
// ============================================================================

import { apiClient } from './api/client';
import type { StockSymbolSearchResponse } from '../types';

// Response types
export interface StockTickerData {
  ticker: string;
  assetType: 'STOCK';
  open: number;
  high: number;
  low: number;
  price: number;
  volume: number;
  latestTradingDay: string;
  previousClose: number;
  change: number;
  changePercent: string;
}

export interface CryptoTickerData {
  ticker: string;
  assetType: 'CRYPTO';
  name: string;
  price: number;
  bidPrice: number;
  askPrice: number;
  lastRefreshed: string;
}

export interface BenchmarkDataPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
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

/**
 * Get historical benchmark data
 */
export async function getBenchmarkData(
  symbol: string,
  startDate: Date,
  endDate: Date,
): Promise<BenchmarkDataPoint[]> {
  return apiClient<BenchmarkDataPoint[]>(
    `/market/benchmark/${symbol.toUpperCase()}`,
    {
      params: {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
    },
  );
}
