import { Decimal } from '../utils/decimal';

export interface Transaction {
  id: string;
  positionId: string;
  type: 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  date: string; // ISO datetime string
  quantity: Decimal | null;
  price: Decimal | null;
  fees: Decimal;
  amount: Decimal; // For dividends and others
  remarks?: string;
  tags: string[];
  createdAt: string;
}

export interface Cashflow {
  id: string;
  type: 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';
  date: string; // ISO datetime string
  currency: string;
  amount: Decimal;
  remarks?: string;
  tags: string[];
  createdAt: string;
  recurringCashflowId?: string;
}

export interface RecurringCashflow {
  id: string;
  type: 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT';
  currency: string;
  amount: Decimal;
  remarks?: string;
  tags: string[];
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  startDate: string;
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE';
  endCount?: number;
  endDate?: string;
  isActive: boolean;
  createdAt: string;
  lastGeneratedDate?: string;
  remainingCount?: number | null;
}

export interface FXConversion {
  id: string;
  date: string;
  fromCurrency: string;
  fromAmount: Decimal;
  toCurrency: string;
  toAmount: Decimal;
  transactionCostCurrency: string;
  transactionCost: Decimal;
  remarks?: string;
  tags: string[];
  createdAt: string;
  recurringFXConversionId?: string;
}

export interface RecurringFXConversion {
  id: string;
  fromCurrency: string;
  fromAmount: Decimal;
  toCurrency: string;
  toAmount: Decimal;
  transactionCostCurrency: string;
  transactionCost: Decimal;
  remarks?: string;
  tags: string[];
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  startDate: string;
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE';
  endCount?: number;
  endDate?: string;
  isActive: boolean;
  createdAt: string;
  lastGeneratedDate?: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface UserSettings {
  currency: string;
  rPercentage: Decimal;
  includeFXInPerformance?: boolean;
  subscriptionTier?: 'FREE' | 'PREMIUM';
  preferredLanguage?: string | null;
}

// Position database record (stored in backend)
export interface PositionRecord {
  id: string;
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  exchange: string;
  currency: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: Decimal | null;
  currentStopLoss: Decimal | null;
  tags: string[];
  remarks: string;
  coinGeckoId: string | null;
  exchangeId: string | null;
  canonicalSymbol: string | null;
  createdAt: string;
}

export interface StockSymbolSearchExchange {
  id: string;
  exchangeCode: string;
  name: string;
  currency: string;
}

export interface StockSymbolSearchMatch {
  canonicalSymbol: string;
  displaySymbol: string;
  description: string;
  exchange: StockSymbolSearchExchange;
}

export interface StockSymbolSearchResponse {
  query: string;
  matches: StockSymbolSearchMatch[];
}

// Position with calculated fields (for display in UI)
export interface Position extends PositionRecord {
  quantity: Decimal;
  initialEntry: Decimal | null;
  avgEntry: Decimal;
  currentPrice: Decimal | null;
  marketValue: Decimal;
  marketValueInBase: Decimal;
  totalPnl: Decimal;
  unrealisedPnl: Decimal;
  realisedPnl: Decimal;
  percentOfNav: Decimal;
  riskInR: Decimal | null;
  positionSizeInR: Decimal | null;
  isOpen: boolean;
}

// Legacy - kept for backward compatibility
export interface PositionMetadata {
  id?: string;
  initialStopLoss?: Decimal | null;
  currentStopLoss?: Decimal | null;
  exchange?: string;
  currency?: string;
  entryDateTime?: string;
  entryDate?: string;
  exitDate?: string | null;
  remarks?: string;
  coinGeckoId?: string | null;
  exchangeId?: string | null;
  canonicalSymbol?: string | null;
  createdAt?: string;
}

export interface PortfolioMetrics {
  nav: Decimal;
  totalPnl: Decimal;
  twrr: Decimal;
  marketExposure: Decimal;
  cashBalance: Decimal;
}

export type DateFilter = '1M' | '6M' | 'YTD' | '1Y' | 'ALL';
