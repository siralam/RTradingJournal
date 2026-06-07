/**
 * Domain events emitted by the historical-data module.
 *
 * historical-data is a pure, immutable fact store and must not depend on any
 * consuming module (portfolio, etc.). It announces facts via these events;
 * consumers subscribe. The dependency therefore points the correct way:
 * consumers → historical-data (they import this contract), never the reverse.
 */

/** Emitted after one or more corporate-action SPLIT rows are ingested. */
export const SPLIT_INGESTED_EVENT = 'historical.split.ingested';

export interface SplitIngestedEvent {
  /**
   * The corporate_actions ticker key the split was written under
   * (`canonicalSymbol ?? ticker`). Consumers match positions on this.
   */
  ticker: string;
}

/**
 * Emitted after one or more *settled* daily close bars are ingested for a stock
 * ticker. Consumed by market-data's `LivePriceReconcileListener`, which heals a
 * stale live Redis price (e.g. an intraday snapshot frozen because the live
 * refresh stopped before the official close settled) by overwriting it with the
 * authoritative settled close — but only while that market is closed, so a fresh
 * intraday quote is never clobbered. See `DECISIONS.md` ADR-36.
 */
export const CLOSE_INGESTED_EVENT = 'historical.close.ingested';

export interface CloseIngestedEvent {
  /** The `stock_price_history` ticker key (`canonicalSymbol ?? ticker`). */
  ticker: string;
  /** Quote currency of the ingested bars — used to gate on market hours. */
  currency: string;
}
