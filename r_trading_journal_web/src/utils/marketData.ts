// ============================================================================
// MARKET DATA API - NestJS Backend
// ============================================================================

const NESTJS_API_BASE =
  import.meta.env.VITE_API_BASE || 'http://localhost:3001';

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
}

/**
 * Get exchange and currency info for a stock ticker (cached via Redis on backend)
 */
export async function getSymbolInfo(ticker: string): Promise<SymbolInfo> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/exchange/${ticker.toUpperCase()}`,
  );
  if (!response.ok)
    throw new Error(`Failed to fetch symbol info for ${ticker}`);
  return response.json();
}

/**
 * Search Finnhub for stock symbols. Backend filters to common stocks whose
 * suffix maps to a known exchange. Throws on rate-limit / network error.
 */
export async function searchStockSymbols(
  query: string,
): Promise<import('../types').StockSymbolSearchResponse> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/stock-search?q=${encodeURIComponent(query)}`,
  );
  if (!response.ok) {
    const reason =
      response.status === 503 ? 'rate-limit' : `${response.status}`;
    throw new Error(`Stock symbol search failed: ${reason}`);
  }
  return response.json();
}

/**
 * Get stock ticker data
 */
export async function getStockTicker(ticker: string): Promise<StockTickerData> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/ticker/stock/${ticker.toUpperCase()}`,
  );
  if (!response.ok) throw new Error(`Failed to fetch stock data for ${ticker}`);
  return response.json();
}

/**
 * Get crypto ticker data
 */
export async function getCryptoTicker(
  ticker: string,
): Promise<CryptoTickerData> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/ticker/crypto/${ticker.toUpperCase()}`,
  );
  if (!response.ok)
    throw new Error(`Failed to fetch crypto data for ${ticker}`);
  return response.json();
}

/**
 * Get prices for multiple tickers
 */
export async function getBatchPrices(
  tickers: Array<{
    assetType: 'STOCK' | 'CRYPTO';
    ticker: string;
    coinGeckoId?: string;
  }>,
): Promise<Record<string, number>> {
  const response = await fetch(`${NESTJS_API_BASE}/market/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickers }),
  });
  if (!response.ok) throw new Error('Failed to fetch batch prices');
  return response.json();
}

/**
 * Get FX rates for all currencies relative to a base currency.
 * Rates use "multiply to convert" convention: amount * rates[currency] = amount in base currency.
 */
export async function getFXRates(
  baseCurrency: string,
): Promise<FXRateResponse> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/fx-rates?base=${baseCurrency.toUpperCase()}`,
  );
  if (!response.ok)
    throw new Error(`Failed to fetch FX rates for ${baseCurrency}`);
  return response.json();
}

/**
 * Fetch the full CoinGecko coin list for client-side search.
 * Cached on the backend in Redis for 7 days.
 */
export async function fetchAllCoins(): Promise<CoinListEntry[]> {
  const response = await fetch(`${NESTJS_API_BASE}/market/coins`);
  if (!response.ok) throw new Error('Failed to fetch coin list');
  return response.json();
}

/**
 * Get historical benchmark data
 */
export async function getBenchmarkData(
  symbol: string,
  startDate: Date,
  endDate: Date,
): Promise<BenchmarkDataPoint[]> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/benchmark/${symbol.toUpperCase()}?startDate=${startDate.toISOString()}&endDate=${endDate.toISOString()}`,
  );
  if (!response.ok)
    throw new Error(`Failed to fetch benchmark data for ${symbol}`);
  return response.json();
}
