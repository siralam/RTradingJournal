import { Decimal } from './decimal';

/**
 * Calculator-internal types. Decoupled from Prisma models so the pure
 * calculator layer has no Nest / Prisma runtime dependency beyond Decimal.
 *
 * Adapter code (PortfolioService) is responsible for shaping rows from
 * Prisma into these types.
 */

export type AssetType = 'STOCK' | 'CRYPTO' | 'CUSTOM';

export type TransactionType = 'BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS';

export interface CalcTransaction {
  id: string;
  type: TransactionType;
  ticker: string;
  assetType: AssetType;
  /** ISO 8601 string. */
  date: string;
  quantity: Decimal | null;
  price: Decimal | null;
  fees: Decimal;
  amount: Decimal;
  /** ISO 8601 string used as same-datetime tiebreaker. */
  createdAt: string;
}

/**
 * A corporate-action split in the calculator's framework-free shape.
 * `ratio = numerator / denominator` (forward split > 1, reverse split < 1).
 * Applies to the running position from `date` (the ex-date) forward.
 */
export interface CalcSplit {
  type: 'SPLIT';
  ticker: string;
  /** ISO 8601 string (ex-date). */
  date: string;
  ratio: Decimal;
}

/**
 * A single event in the merged replay stream: either a transaction or a
 * split. Discriminated on `type` (`SPLIT` vs the transaction types).
 */
export type CalcEvent = CalcTransaction | CalcSplit;

/**
 * Fully-enriched open-position view returned by
 * `PortfolioService.getOpenPositions`. Mapped to `OpenPositionResponseDto`
 * by `toEnrichedPositionDto`.
 */
export interface CalcPosition {
  id: string;
  ticker: string;
  assetType: AssetType;
  exchange: string;
  currency: string;
  entryDate: string;
  exitDate: string | null;
  initialStopLoss: Decimal | null;
  currentStopLoss: Decimal | null;
  remarks: string | null;
  cryptoAssetId: string | null;
  exchangeId: string | null;
  canonicalSymbol: string | null;
  /**
   * Free-text display name for CUSTOM positions (no asset master exists for
   * them). Null for STOCK/CRYPTO and when the user set no name.
   */
  customName: string | null;
  /**
   * Latest user-set manual price (CUSTOM only). Null for STOCK/CRYPTO and
   * when never set — `currentPrice` then falls back to the last BUY/SELL
   * transaction price.
   */
  manualPrice: Decimal | null;
  /** ISO 8601. When the manual price was last updated (CUSTOM only). */
  manualPriceUpdatedAt: string | null;
  /** Human-readable asset name shown under the symbol. Null when unknown. */
  assetName: string | null;
  benchmark: string | null;
  /** User-set target allocation as a percent of NAV (e.g. 12.34 = 12.34%). Null when unset. Pure pass-through — no calc reads it. */
  targetNavPercent: Decimal | null;
  createdAt: string;
  tags: string[];
  /** ISO 8601 string. Null when the position has no live transactions. */
  lastTransactionDate: string | null;

  quantity: Decimal;
  initialEntry: Decimal | null;
  avgEntry: Decimal;
  currentPrice: Decimal | null;
  /**
   * Live absolute price change for the current session / trailing-24h window
   * (asset-type dependent — see market-data `PriceDetail`). Null when the
   * provider gave no figure, and always null for CRYPTO (no absolute change
   * source). Never fabricated as 0.
   */
  priceChange: Decimal | null;
  /**
   * Live change as a FRACTION (0.0095 = 0.95%), not a percent figure. Null
   * when unavailable — never 0.
   */
  priceChangePercent: Decimal | null;
  /**
   * `marketValue` / `marketValueInBase` / `totalPnl` / `unrealisedPnl` are
   * `null` when THIS position has no current price (live Redis miss that the
   * poll window didn't heal, or a CUSTOM position with no observation yet) —
   * mark-to-market is unknowable, and a fabricated 0 would silently understate
   * the row (convention 14). The metrics endpoint refuses to aggregate in that
   * state (503 PRICE_DATA_UNAVAILABLE); the open-positions list serves the
   * gap structurally instead so it stays usable as the remedy surface.
   */
  marketValue: Decimal | null;
  marketValueInBase: Decimal | null;
  totalPnl: Decimal | null;
  unrealisedPnl: Decimal | null;
  realisedPnl: Decimal;
  /**
   * Journaled income for the position = Σ of DIVIDEND + OTHERS transaction
   * amounts (the position's own currency, signed). This is exactly the income
   * component the pnl-calculator folds into `realisedPnl`, surfaced separately so
   * the frontend can render the position's own return as a TOTAL return (price +
   * income), apples-to-apples with the total-return benchmark. A genuine `0`
   * (not a gap) when the position has no income transactions.
   */
  journaledIncome: Decimal;
  /**
   * Lifetime invested cost basis = `lifetimeAvgEntryPrice × |openedQuantity|`
   * (position currency) — the correct denominator for the income yield, since
   * `journaledIncome` is LIFETIME income (earned across all shares ever held),
   * NOT just the current open lot. Dividing income by this (rather than the
   * current-lot `avgEntry × |quantity|`) keeps the income yield correctly scaled
   * after a partial sell-down. `null` until the opening legs have been aggregated
   * (e.g. a pre-aggregate-backfill row) — the client then omits the income term
   * (never fabricates a denominator).
   */
  lifetimeCostBasis: Decimal | null;
  /**
   * `percentOfNav` / `riskInR` / `positionSizeInR` are NAV-derived, so they are
   * `null` on EVERY row (not just the affected one) while any open position in
   * the portfolio is missing a price — the NAV denominator (and the R value
   * derived from it) is unknowable, and a partial-NAV figure would be a wrong
   * number, not an approximation. `riskInR` / `positionSizeInR` are also null
   * for their pre-existing per-row reasons (no stop set, no entry price, …).
   */
  percentOfNav: Decimal | null;
  riskInR: Decimal | null;
  positionSizeInR: Decimal | null;
  isOpen: boolean;

  /**
   * Entry-day benchmark close adjusted onto the window-end **total-return**
   * basis (split-adjusted + dividend-reinvestment factor folded in, ADR-47), so
   * `(atWindowEnd − atEntry)/atEntry` is a total return, not price-only. A
   * synthetic adjusted basis, not a raw quoted price (the stored close stays
   * immutable). Null when no benchmark is set OR the series doesn't reach the
   * entry date.
   */
  benchmarkPriceAtEntry: Decimal | null;
  /**
   * Benchmark close price at the window end. For open positions the window
   * end is "now" (latest daily close — lags live by up to one trading day).
   */
  benchmarkPriceAtWindowEnd: Decimal | null;
}

export interface PortfolioMetrics {
  nav: Decimal;
  totalPnl: Decimal;
  xirr: Decimal;
  projectedAnnualReturn: Decimal;
  // The four return *rates* are `null` (never a fabricated "0") when they cannot
  // be computed honestly — a §6.3 data gap (opening NAV / historical FX not yet
  // backfilled) or no measurable period. A genuine computed 0 stays "0".
  // `*Twr` are the time-weighted variants; the unsuffixed ones stay money-weighted.
  ytdReturn: Decimal | null;
  ytdReturnTwr: Decimal | null;
  ytdPnl: Decimal;
  pnlSinceInceptionReturn: Decimal | null;
  pnlSinceInceptionReturnTwr: Decimal | null;
  /**
   * Portfolio inception day (ISO `YYYY-MM-DD`): the day of the earliest
   * transaction / cashflow / FX-conversion event. `null` for a portfolio
   * with no activity yet — never a fabricated date.
   */
  inceptionDate: string | null;
  marketExposure: Decimal;
  exposurePercent: Decimal;
  cashBalance: Decimal;
  /**
   * Whether the portfolio has at least one (non-soft-deleted) Transaction.
   * Drives the dashboard first-run / onboarding takeover: `false` marks a
   * brand-new user, so the web shows onboarding instead of all-zero KPIs. A raw
   * domain fact, not the UI `isFirstRun` concept (convention #15). Computed via
   * a single indexed `transaction.findFirst` on the direct `portfolioId`
   * column. A cash-only portfolio (deposits but no trades) is still `false`.
   */
  hasTransactions: boolean;
  /**
   * When the FX rates behind every base-currency figure above were observed
   * (ISO 8601). `null` = no FX was needed (single-currency portfolio), or the
   * cache entry predates this field. Never fabricated.
   */
  fxRatesAsOf: string | null;
  /**
   * True when those rates came from the last-known-good store because the live
   * provider was unavailable. A raw fact about which path served them.
   */
  fxRatesStale: boolean;
}
