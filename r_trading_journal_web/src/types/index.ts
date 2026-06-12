import { Decimal } from '../utils/decimal';

export interface Transaction {
  id: string;
  positionId: string;
  type: 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  /**
   * The owning position's currency (entity-level amounts are shown in this
   * currency, never converted). Resolved server-side; null when unknown.
   */
  currency: string | null;
  /**
   * Human-readable asset (company) name, resolved server-side from the asset
   * master. Null when unknown / not yet fetched (never fabricated). Only
   * populated by the list endpoint.
   */
  assetName: string | null;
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
  // No toAmount: each generated occurrence's target amount is computed from the
  // latest FX rate at generation time (the future rate is unknowable).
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
  /** Occurrences still to fire (AFTER_COUNT only); null otherwise. */
  remainingCount?: number | null;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

/**
 * In-app notification (`GET /notifications`, header bell). Named
 * `AppNotification` because the DOM lib already declares a global
 * `Notification` — a bare reference in a file that forgets the import would
 * silently bind to the browser type instead of failing to compile.
 */
export interface AppNotification {
  id: string;
  /** Optional headline above the body. `null` = body-only notification. */
  title: string | null;
  body: string;
  /**
   * Optional click-through target: app-internal route path (e.g.
   * "/transactions") or absolute http(s) URL. `null` = read-only item.
   */
  url: string | null;
  isRead: boolean;
  /** ISO 8601 creation timestamp. */
  createdAt: string;
}

export interface UserSettings {
  currency: string;
  rPercentage: Decimal;
  subscriptionTier?: 'FREE' | 'PREMIUM';
  preferredLanguage?: string | null;
  /** IANA timezone name (e.g. "Asia/Hong_Kong"). Defaults to "UTC" on the backend. */
  timezone?: string | null;
  /**
   * Resolved display name shown across the UI. Backend falls back to the
   * portion of the email before "@" when the user has not set one; we cannot
   * distinguish a custom value from a fallback at this layer.
   */
  displayName: string;
}

export interface LinkedProvider {
  provider: string;
  email: string | null;
  linkedAt: string;
}

export interface AuthProfile {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  hasPassword: boolean;
  linkedProviders: LinkedProvider[];
}

// Position database record (stored in backend). Returned by POST/PUT /positions
// (CRUD endpoints). Matches `PositionResponseDto` on the backend.
export interface PositionRecord {
  id: string;
  portfolioId: string;
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  exchange: string;
  currency: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: Decimal | null;
  currentStopLoss: Decimal | null;
  tags: string[];
  remarks: string | null;
  cryptoAssetId: string | null;
  exchangeId: string | null;
  canonicalSymbol: string | null;
  /**
   * Optional comparison-benchmark ticker (one of `SUPPORTED_BENCHMARKS`).
   * Null when not set. Settable from the create / edit position dialogs.
   */
  benchmark: string | null;
  createdAt: string;
}

/**
 * Human-readable asset name shown under the symbol in the position lists
 * (e.g. "Apple Inc", "Bitcoin"). Resolved server-side from the asset master
 * (StockAsset / CryptoAsset) and surfaced only on the read views (open +
 * closed) — NOT on the base CRUD record. Null when unknown / not yet fetched —
 * render nothing, never a placeholder.
 */
type WithAssetName = { assetName: string | null };

// Closed-position aggregate shape returned by GET /positions/closed.
// Inherits all PositionRecord fields (so the existing detail / edit / delete
// dialogs can be reused without a follow-up GET /positions/:id) and adds the
// two denormalized closed-only columns. No live-data fields (currentPrice,
// marketValue, %NAV, sizeR/riskInR) — those are only meaningful for opens.
export interface ClosedPosition extends PositionRecord, WithAssetName {
  lastTransactionDate: string | null;
  realisedPnl: Decimal;
  /**
   * Lifetime volume-weighted average price of the opening trades, in the
   * position's own currency. Null until an opening leg exists (never 0).
   */
  avgEntryPrice: Decimal | null;
  /**
   * Lifetime VWAP of the closing trades, position currency. Null until a
   * closing leg exists.
   */
  avgExitPrice: Decimal | null;
  /**
   * Signed total opened quantity: magnitude = cost-basis shares, sign = first
   * opening direction (+ long, − short). Null when nothing has been opened.
   * Used with `avgEntryPrice` to derive Return % and with `realisedPnl` for
   * the cost basis. See `closedReturnPercent`.
   */
  openedQuantity: Decimal | null;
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

// Open position enriched with server-computed aggregation fields (price, P&L,
// %NAV, R units). Returned by GET /positions/open. Matches
// `OpenPositionResponseDto` on the backend. The `Position` alias is kept for
// downstream consumers that don't yet care about open-vs-closed.
export interface OpenPosition extends PositionRecord, WithAssetName {
  quantity: Decimal;
  initialEntry: Decimal | null;
  avgEntry: Decimal;
  currentPrice: Decimal | null;
  /**
   * Absolute live price change in the position currency. STOCK = vs previous
   * close; CRYPTO = always null (provider gives no absolute change). Null when
   * unavailable — never fabricated as 0.
   */
  change: Decimal | null;
  /**
   * Live change as a decimal FRACTION (0.0095 = 0.95%), not a display percent.
   * STOCK = vs previous close, CRYPTO = trailing-24h. Null when unavailable.
   */
  changePercent: Decimal | null;
  marketValue: Decimal;
  marketValueInBase: Decimal;
  totalPnl: Decimal;
  unrealisedPnl: Decimal;
  realisedPnl: Decimal;
  percentOfNav: Decimal;
  riskInR: Decimal | null;
  positionSizeInR: Decimal | null;
  isOpen: boolean;
  /**
   * Most recent transaction date (ISO 8601). Null when the position has no
   * live transactions yet.
   */
  lastTransactionDate: string | null;
  /**
   * Benchmark close on the position's entry date, in the benchmark's native
   * currency. Nearest-prior close. Null when no benchmark is set or the
   * benchmark series does not reach back to the entry date.
   */
  benchmarkPriceAtEntry: Decimal | null;
  /**
   * Benchmark close at the window end ("now" for open positions — latest daily
   * close, lags live by up to one trading day). Paired with
   * `benchmarkPriceAtEntry` to derive a currency-agnostic benchmark % return.
   */
  benchmarkPriceAtWindowEnd: Decimal | null;
}

/**
 * Legacy alias for `OpenPosition`. Most pre-Step-D code imports `Position`;
 * Step D5 will sweep those to `OpenPosition` and drop this alias. Until then,
 * either name resolves to the same type — `OpenPosition` is the preferred
 * spelling for new code.
 */
export type Position = OpenPosition;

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
  cryptoAssetId?: string | null;
  exchangeId?: string | null;
  canonicalSymbol?: string | null;
  createdAt?: string;
}

export interface PortfolioMetrics {
  nav: Decimal;
  totalPnl: Decimal;
  xirr: Decimal;
  projectedAnnualReturn: Decimal;
  // Return *rates* are null (never a fabricated 0) on a backend data gap — a
  // gap must render as `--`, not a real flat result. `*Twr` are the
  // time-weighted twins of the money-weighted `ytdReturn`/`pnlSinceInceptionReturn`.
  ytdReturn: Decimal | null;
  ytdReturnTwr: Decimal | null;
  ytdPnl: Decimal;
  pnlSinceInceptionReturn: Decimal | null;
  pnlSinceInceptionReturnTwr: Decimal | null;
  /**
   * Portfolio inception day (ISO `YYYY-MM-DD`, UTC) — the first-activity day
   * (earliest transaction / cashflow / FX event), shown as the "since {date}"
   * caption. Null when the portfolio has no activity yet — render no caption,
   * never a fabricated date. Deliberately method-neutral (broader than the
   * XIRR / TWRR measurement anchors) — see API_CONTRACTS.md.
   */
  inceptionDate: string | null;
  marketExposure: Decimal;
  exposurePercent: Decimal;
  cashBalance: Decimal;
  /**
   * The calendar year the server's YTD math is accumulating into.
   * Derived from UTC time on the backend — use this for the "YTD <year>" label
   * so the client always matches the server's year boundary.
   */
  currentYear: number;
}

/**
 * One day of the historical equity curve (`GET /portfolio/nav/history`), in
 * the portfolio base currency. `pnl` is cumulative NAV-identity P&L since
 * inception (NAV − net external contributions to date) — the performance
 * chart derives daily TWRR sub-period factors from consecutive points
 * (`1 + Δpnl/prevNav`, ADR-39).
 */
export interface NavHistoryPoint {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  nav: Decimal;
  pnl: Decimal;
}

/** A backfill key still PENDING / IN_PROGRESS — gaps expected to fill soon. */
export interface PendingBackfill {
  key: string;
  /** ISO 8601 timestamp the key entered its current pending state. */
  since: string;
}

export interface NavHistory {
  /** One point per KNOWN-valued day, ascending. Gap days are absent. */
  data: NavHistoryPoint[];
  pending: PendingBackfill[];
}

/**
 * Daily close series for one whitelisted benchmark
 * (`GET /market/benchmark-history`). Closes are in the benchmark's own quote
 * currency — the chart renders unit-less % returns, so the currency never
 * surfaces (ADR-22). Gap days (weekend / holiday / backfill gap) are absent.
 */
export interface BenchmarkHistorySeries {
  symbol: string;
  points: Array<{ date: string; close: Decimal }>;
}
