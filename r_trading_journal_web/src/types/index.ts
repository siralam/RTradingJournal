import { Decimal } from '../utils/decimal';

/**
 * Position asset type. `CUSTOM` = a manually-priced holding with no
 * market-data provider (ADR-51): free-text ticker, user-set price.
 */
export type AssetType = 'STOCK' | 'CRYPTO' | 'CUSTOM';

export interface Transaction {
  id: string;
  positionId: string;
  type: 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';
  ticker: string;
  assetType: AssetType;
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
  /**
   * Whether the user has reached their monthly AI usage cap. The UI disables the
   * AI assistant input + shows a message when true. The actual cap and spend are
   * intentionally not exposed by the backend (server-internal).
   */
  reachedAiUsageCap: boolean;
  /**
   * Whether the user holds the admin entitlement. Consumed only by the
   * separate admin app's shell (ADR-52) — the user app ignores it, and the
   * backend AdminGuard (404 for non-admins) stays the real gate.
   */
  isAdmin: boolean;
  /**
   * Whether THIS DEPLOYMENT can store screenshot attachments on a support
   * request (i.e. object storage is configured — ADR-74). A deployment
   * capability, not a user attribute; it rides here because the client
   * already fetches this payload on load. Reports credential presence, not
   * reachability. The Help & Feedback form hides its attachment control when
   * false rather than offering one that always fails.
   */
  attachmentsEnabled: boolean;
  preferredLanguage?: string | null;
  /**
   * Colour theme the user picked. `null` = not chosen yet; the app shows
   * light for it today (kept apart from 'light' so it can later mean
   * "follow the device"). See src/utils/theme.ts.
   */
  theme: 'light' | 'dark' | null;
  /**
   * Colours for up / down moves: 'up-green' or 'up-red'. `null` = not chosen
   * yet; the browser language decides. See src/utils/priceColors.ts.
   */
  priceColors: 'up-green' | 'up-red' | null;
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
  assetType: AssetType;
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
   * Free-text display name for CUSTOM positions (no asset master exists for
   * them — `assetName` resolves from this). Null for STOCK/CRYPTO and when
   * the user set no name; never an empty string.
   */
  customName: string | null;
  /**
   * Latest user-set manual price (CUSTOM only). Null for STOCK/CRYPTO and
   * when never set — `currentPrice` then falls back to the last BUY/SELL
   * trade price server-side. Never fabricated.
   */
  manualPrice: Decimal | null;
  /**
   * When the manual price was last updated (ISO, server-set). Null when
   * `manualPrice` is null.
   */
  manualPriceUpdatedAt: string | null;
  /**
   * Optional comparison-benchmark ticker (one of `SUPPORTED_BENCHMARKS`).
   * Null when not set. Settable from the create / edit position dialogs.
   */
  benchmark: string | null;
  /**
   * Optional user-set target allocation as a percent of NAV (e.g. `12.34` =
   * 12.34%). Null when not set. Settable from the create / edit position
   * dialogs (0.01–100, ≤2 dp). Distinct from the live computed `percentOfNav`.
   */
  targetNavPercent: Decimal | null;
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
  /**
   * Null when the position has no current price (live price gap / CUSTOM with
   * no observation) — mark-to-market is unknowable, never a fabricated 0.
   * Rendered as `--`.
   */
  marketValue: Decimal | null;
  marketValueInBase: Decimal | null;
  totalPnl: Decimal | null;
  unrealisedPnl: Decimal | null;
  realisedPnl: Decimal;
  /**
   * Lifetime invested cost basis (lifetimeAvgEntryPrice × |openedQuantity|,
   * position currency, fees excluded) — all the money ever put into the
   * position. The denominator of the lifetime Performance % (`totalPnl ÷
   * lifetimeCostBasis`, ADR-77) and the detail dialog's "Invested" card. Null
   * until the opening-leg aggregates exist; the % is then a gap (`--`), never a
   * fabricated denominator.
   */
  lifetimeCostBasis: Decimal | null;
  /**
   * Null on EVERY row (not just the affected one) while any open position is
   * missing a current price — the NAV denominator (and the R value derived
   * from it) is unknowable, so a partial-NAV figure is never served.
   */
  percentOfNav: Decimal | null;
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
   * P&L since the previous day's close, and the same figure as a PERCENT of
   * that close (already a percent on the wire — do NOT multiply by 100).
   * Both null on a server-side gap; a genuinely flat day is a real 0.
   *
   * Not to be confused with `PerformanceChartRow.dayPnl`, which measures
   * against the previous point the CHART plots (window-dependent). This pair
   * always measures against the previous calendar day. See DECISIONS.md ADR-79.
   */
  dayPnl: Decimal | null;
  dayPnlReturn: Decimal | null;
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
   * Whether the portfolio has at least one (non-soft-deleted) Transaction.
   * `false` → brand-new user; the Dashboard shows the first-run / onboarding
   * takeover instead of all-zero KPIs. A raw domain fact from the server, NOT
   * the UI `isFirstRun` concept — derive that at the call site
   * (`isFirstRun = metricsQuery.isSuccess && !metrics.hasTransactions`).
   */
  hasTransactions: boolean;
  /**
   * The calendar year the server's YTD math is accumulating into.
   * Derived from UTC time on the backend — use this for the "YTD <year>" label
   * so the client always matches the server's year boundary.
   */
  currentYear: number;
  /**
   * When the FX rates behind every base-currency figure above were observed
   * (ISO 8601). `null` = no FX was needed (single-currency portfolio), or the
   * vintage is unknown. Never a fabricated timestamp.
   */
  fxRatesAsOf: string | null;
  /**
   * `true` = those rates came from the server's last-known-good store because
   * the live FX provider was unavailable. Only reachable after a sustained
   * outage (the server's rate cache lives 15 minutes). A raw server fact —
   * the UI decides whether to surface it.
   */
  fxRatesStale: boolean;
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
 * One day of a TAG BASKET series (`GET /portfolio/nav/history?tag=`). `nav` is
 * the basket's gross exposure (no cash), `pnl` the basket P&L (ADR-46).
 */
export interface BasketHistoryPoint extends NavHistoryPoint {
  /**
   * Running total, in base currency, of the exposure opened by the basket's
   * trades up to this day. A basket holds no cash, so money bought on a day is
   * not in the previous day's `nav`; the day's return base adds the change in
   * this total (ADR-46 amendment).
   */
  openedExposureToDate: Decimal;
}

export interface BasketHistory {
  data: BasketHistoryPoint[];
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

// ---------------------------------------------------------------------------
// Data import (CSV route — IMPORT_DESIGN.md §4/§6, API_CONTRACTS.md "Import").
// Both import routes (CSV now, AI later) converge on this server-side session
// shape. Money fields (quantity/price/fees) cross the wire as decimal strings
// and are parsed to Decimal on ingress (convention #9); a field that failed to
// parse is `null` with a matching `errors[]` entry (never a fabricated default,
// convention #14). Error/failure `code`s are machine strings — the frontend
// owns the localized copy (convention #15).
// ---------------------------------------------------------------------------

export type ImportSource = 'CSV' | 'AI';
export type ImportPositionMatching = 'MERGE' | 'CREATE_NEW';
export type ImportSessionStatus =
  | 'VALIDATING'
  | 'VALIDATION_FAILED'
  | 'AWAITING_CONFIRMATION'
  | 'COMMITTING'
  | 'COMMITTED'
  | 'FAILED'
  | 'DISCARDED'
  // AI route (source=AI): the session exists but has no valid preview yet (first
  // turn pending, or a refusal on turn 1).
  | 'AI_CHATTING'
  // AI route: an extraction turn is in flight — the model is producing the
  // canonical CSV and it is being validated. Poll until it leaves this state.
  | 'AI_EXTRACTING';
export type ImportAssetType = 'STOCK' | 'CRYPTO';
export type ImportTransactionType = 'BUY' | 'SELL';

/** A single validation / resolution error attached to a staged row. */
export interface ImportRowError {
  /** Machine code (e.g. `INVALID_DATE_FORMAT`); the frontend maps it to copy. */
  code: string;
  /** Which canonical field the error is about (omitted for whole-row errors). */
  field?: string;
  /** The offending raw input, so the preview can show what to fix. */
  value?: string;
}

/** One staged transaction row in the preview (`StagedImportRow`). */
export interface ImportRow {
  /** 1-based DATA row number (header excluded). */
  rowNumber: number;
  /** Resolved ISO-8601 UTC instant, or null when the date failed to parse. */
  date: string | null;
  symbol: string | null;
  assetType: ImportAssetType | null;
  type: ImportTransactionType | null;
  /** Positive MAGNITUDE (the buy/sell direction lives in `type`). Null = unparseable. */
  quantity: Decimal | null;
  price: Decimal | null;
  fees: Decimal | null;
  currency: string | null;
  remarks: string | null;
  /** Empty = clean row. A non-empty list means the row is skipped at commit. */
  errors: ImportRowError[];
}

/**
 * Per-symbol resolution outcome (`StagedImportSymbol`) — one per distinct
 * (symbol, assetType, currency) group. `action` is the commit intent; `null`
 * with `error` set means the symbol could not be resolved.
 */
export interface ImportSymbol {
  symbol: string;
  assetType: ImportAssetType;
  currency: string;
  /** TRUE count of rows in this group (NOT capped by the preview row limit). */
  rowCount: number;
  /** How many of `rowCount` are clean (committable) rows. 0 = every row in the
   * group failed, so it creates NO position despite resolving. Count "positions
   * affected" as groups with `validRowCount > 0`, not merely `action !== null`. */
  validRowCount?: number;
  action: 'MERGE' | 'CREATE' | null;
  /** Resolution failure code when `action` is null. */
  error?: string;
  canonicalSymbol?: string;
  exchangeId?: string;
  exchangeName?: string;
  /** The instrument's actual trading currency — set only on a
   * STOCK_CURRENCY_MISMATCH, so the card can say "listed in {actual}, not {currency}". */
  actualCurrency?: string;
  cryptoAssetId?: string;
  /** The existing live position a MERGE will add to. */
  positionId?: string;
}

/** The staged import preview the client renders and later confirms. */
export interface ImportSession {
  id: string;
  source: ImportSource;
  status: ImportSessionStatus;
  timezone: string;
  positionMatching: ImportPositionMatching;
  /** Full parsed row count (the summary line uses this, not `rows.length`).
   * Null while VALIDATING / VALIDATION_FAILED (not yet known — never 0). */
  totalRows: number | null;
  /** Rows carrying ≥1 error — these are skipped at commit. Null until validated. */
  errorCount: number | null;
  /** Transactions created — set only once COMMITTED. Null otherwise (never 0). */
  committedCount: number | null;
  /** Machine failure code, set only on FAILED. Null otherwise. */
  failureReason: string | null;
  /** Capped preview (≤ 500): failed rows first, then valid rows. */
  rows: ImportRow[];
  symbols: ImportSymbol[];
  /** Header columns that were unrecognised and dropped (deduped). Shown as a
   * non-fatal note — an unrecognised column never fails the upload. Empty when
   * every column was recognised. */
  ignoredColumns: string[];
  createdAt: string;
  expiresAt: string;
}

// ─── LLM / AI chat (first AI infra — ADR-43) ─────────────────────────────────

/** A selectable model returned by `GET /llm/models`. */
export interface LlmModel {
  id: string;
  label: string;
  /** Usable context window in tokens, or null when unknown (never a fake 0). */
  contextLength: number | null;
}

export type LlmChatRole = 'system' | 'user' | 'assistant';

export interface LlmChatMessage {
  role: LlmChatRole;
  content: string;
}

/** A non-streaming reply from `POST /llm/chat`. */
export interface LlmChatResult {
  /** The model the provider actually served. */
  model: string;
  content: string;
  finishReason: string | null;
  /** Token usage, or null when the provider did not report it (never a fake 0). */
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } | null;
}

/** One uploaded file in an AI-import session (name + size; never the text). */
export interface AiImportFile {
  filename: string;
  bytes: number;
}

/** One stored turn of the AI-import conversation. */
export interface AiImportMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** A resumable AI-import session (`source=AI`). A SUPERSET of `ImportSession`:
 * the model turns the uploaded files into canonical rows, so the session carries
 * the SAME staged preview fields (`status`/`rows`/`symbols`/`totalRows`/… — the
 * right pane reuses `ImportReview`) PLUS the chat `files` + `messages` for the
 * left pane. Confirm reuses the shared, source-blind commit. (ADR-43 A1.) */
export interface AiImportSession extends ImportSession {
  files: AiImportFile[];
  messages: AiImportMessage[];
}

/**
 * One entry on the product roadmap (`GET /roadmap`).
 *
 * Both language variants arrive raw — the server never resolves a language
 * (`API_CONTRACTS.md`), so the client picks by its active `i18n.language` and
 * falls back to the `en` variant. "Absent" is always `null`, never `""`: the
 * admin write path normalises blanks and a DB constraint backs it up, so a
 * `null` here means "not translated" and nothing else.
 *
 * `timeLabel*` null means the entry has NO date — render no label, never a
 * placeholder.
 */
export interface RoadmapItem {
  id: string;
  timeLabelEn: string | null;
  timeLabelZhTw: string | null;
  titleEn: string;
  titleZhTw: string | null;
  // Nullable like the rest: only `titleEn` is guaranteed. A title-only entry
  // renders no paragraph — never a placeholder.
  descriptionEn: string | null;
  descriptionZhTw: string | null;
}
