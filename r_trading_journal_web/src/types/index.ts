export interface Transaction {
  id: string
  positionId: string
  type: 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS'
  ticker: string
  assetType: 'STOCK' | 'CRYPTO'
  date: string // ISO datetime string
  units?: number
  price?: number
  fees: number
  amount: number // For dividends and others
  remarks?: string
  tags: string[]
  createdAt: string
}

export interface Cashflow {
  id: string
  type: 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'
  date: string // ISO datetime string
  currency: string
  amount: number
  remarks?: string
  tags: string[]
  createdAt: string
  recurringCashflowId?: string // Link to recurring cashflow if generated from one
}

export interface RecurringCashflow {
  id: string
  type: 'DEPOSIT' | 'WITHDRAWAL' | 'COST' | 'PROFIT'
  currency: string
  amount: number
  remarks?: string
  tags: string[]
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number // e.g., 1 for every month, 2 for every 2 months
  startDate: string // ISO datetime string
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE'
  endCount?: number // Number of occurrences if endType is AFTER_COUNT
  endDate?: string // ISO datetime string if endType is ON_DATE
  isActive: boolean
  createdAt: string
  lastGeneratedDate?: string // Last date we generated cashflows up to
  remainingCount?: number | null // Only set when endType is AFTER_COUNT
}

export interface FXConversion {
  id: string
  date: string // ISO datetime string
  fromCurrency: string
  fromAmount: number
  toCurrency: string
  toAmount: number
  transactionCostCurrency: string
  transactionCost: number
  remarks?: string
  tags: string[]
  createdAt: string
  recurringFXConversionId?: string // Link to recurring FX conversion if generated from one
}

export interface RecurringFXConversion {
  id: string
  fromCurrency: string
  fromAmount: number
  toCurrency: string
  toAmount: number
  transactionCostCurrency: string
  transactionCost: number
  remarks?: string
  tags: string[]
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  startDate: string // ISO datetime string
  endType: 'NEVER' | 'AFTER_COUNT' | 'ON_DATE'
  endCount?: number
  endDate?: string
  isActive: boolean
  createdAt: string
  lastGeneratedDate?: string
}

export interface Tag {
  id: string
  name: string
  color: string
  createdAt: string
}

export interface UserSettings {
  currency: string
  rPercentage: number
  includeFXInPerformance?: boolean
  subscriptionTier?: 'FREE' | 'PREMIUM'
  preferredLanguage?: string | null
}

// Position database record (stored in backend)
export interface PositionRecord {
  id: string
  ticker: string
  assetType: 'STOCK' | 'CRYPTO'
  exchange: string
  currency: string
  entryDate: string // ISO datetime string
  exitDate: string | null // Set when position is closed
  initialStopLoss: number | null
  currentStopLoss: number | null
  tags: string[]
  remarks: string
  coinGeckoId: string | null // CoinGecko coin ID for CRYPTO (e.g. "bitcoin"). Null for STOCK.
  exchangeId: string | null // FK to Exchange row (STOCK only, new flow)
  finnhubSymbolId: string | null // Finnhub query symbol, e.g. "AAPL.MX"
  createdAt: string
}

// Stock symbol search result (from /market/stock-search)
export interface StockSymbolSearchExchange {
  id: string
  finnhubExchangeId: string
  name: string
  currency: string
}

export interface StockSymbolSearchMatch {
  finnhubSymbolId: string
  displaySymbol: string
  description: string
  exchange: StockSymbolSearchExchange
}

export interface StockSymbolSearchResponse {
  query: string
  matches: StockSymbolSearchMatch[]
}

// Position with calculated fields (for display in UI)
export interface Position extends PositionRecord {
  // Calculated fields from transactions
  units: number
  avgEntry: number
  currentPrice: number | null
  marketValue: number
  marketValueInBase: number
  totalPnl: number
  unrealisedPnl: number
  realisedPnl: number
  percentOfNav: number
  riskInR: number | null
  positionSizeInR: number | null
  isOpen: boolean
}

// Legacy - keeping for backward compatibility
export interface PositionMetadata {
  initialStopLoss?: number
  currentStopLoss?: number
  exchange?: string
  currency?: string
  entryDateTime?: string
  remarks?: string
}

export interface PortfolioMetrics {
  nav: number
  totalPnl: number
  twrr: number
  marketExposure: number
  cashBalance: number
}

export type DateFilter = '1M' | '6M' | 'YTD' | '1Y' | 'ALL'