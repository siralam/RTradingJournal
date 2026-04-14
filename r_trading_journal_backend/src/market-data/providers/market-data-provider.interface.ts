export interface QuoteData {
  ticker: string;
  price: number;
  open: number;
  high: number;
  low: number;
  previousClose: number;
  change: number;
  changePercent: number;
  timestamp: number;
}

export interface CryptoQuoteData {
  ticker: string;
  price: number;
  timestamp: number;
}

export interface SymbolInfoResult {
  ticker: string;
  exchange: string | null;
  currency: string | null;
  name: string | null;
}

export interface OHLCVData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketDataProvider {
  getQuote(ticker: string): Promise<QuoteData>;
  getCryptoQuote(ticker: string): Promise<CryptoQuoteData>;
  getSymbolInfo(ticker: string): Promise<SymbolInfoResult>;
  getHistoricalData(
    symbol: string,
    from: Date,
    to: Date,
  ): Promise<OHLCVData[]>;
}

export const MARKET_DATA_PROVIDER = 'MARKET_DATA_PROVIDER';
