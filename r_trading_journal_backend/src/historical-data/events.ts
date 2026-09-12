/**
 * Domain events emitted by the historical-data module.
 *
 * historical-data is a pure, immutable fact store and must not depend on any
 * consuming module (portfolio, etc.). It announces facts via these events;
 * consumers subscribe. The dependency therefore points the correct way:
 * consumers → historical-data (they import this contract), never the reverse.
 */

/** Emitted after one or more stock SPLIT rows are ingested. */
export const SPLIT_INGESTED_EVENT = 'historical.split.ingested';

export interface SplitIngestedEvent {
  /**
   * The stock_split_history ticker key the split was written under
   * (`canonicalSymbol ?? ticker`). Consumers match positions on this.
   */
  ticker: string;
  /**
   * Earliest ex-date (UTC `YYYY-MM-DD`) among the splits just ingested. A
   * split re-values every day from its ex-date forward, so persisted NAV
   * snapshots dated `>= earliestExDate` are stale for holders of this ticker.
   */
  earliestExDate: string;
}

/**
 * Emitted after one or more daily close bars are ingested for a stock ticker.
 *
 * Two consumers, and they want different things from it:
 *  - portfolio's `NavFactEvictionListener` evicts NAV snapshots from
 *    `earliestDay`. It wants EVERY ingest, provisional included — a provisional
 *    close changes the valuation of that day just as a settled one does.
 *  - market-data's `LivePriceReconcileListener` heals a stale live Redis price
 *    by overwriting it with the authoritative settled close (ADR-36). It wants
 *    only SETTLED ingests; see `provisional` below.
 */
export const CLOSE_INGESTED_EVENT = 'historical.close.ingested';

export interface CloseIngestedEvent {
  /** The `stock_price_history` ticker key (`canonicalSymbol ?? ticker`). */
  ticker: string;
  /** Quote currency of the ingested bars — used to gate on market hours. */
  currency: string;
  /**
   * True when the ingested bars are PROVISIONAL (ADR-76) — our own post-session
   * live quote standing in for a settled bar the provider has not published.
   * Absent/false means the provider's settled close.
   *
   * `LivePriceReconcileListener` must ignore a provisional ingest, or the flow
   * closes on itself: the bar it would read back IS that cache's own price, so
   * healing from it overwrites an honest record with a re-derived copy of
   * itself. The listener's query also filters provisional rows out — belt and
   * braces, because the query protects against reading one incidentally while
   * this flag protects against being woken for one.
   */
  provisional?: boolean;
  /**
   * Earliest bar date (UTC `YYYY-MM-DD`) ingested in this run. Persisted NAV
   * snapshots dated `>= earliestDay` may have been valued from a now-changed
   * (or previously missing) close for holders of this ticker.
   */
  earliestDay: string;
}

/**
 * Emitted after one or more daily FX rate points (`fx_rate_history`) are
 * ingested for a USD/quote pair. Consumed by portfolio's
 * `NavFactEvictionListener`: a late-filled (or corrected) historical rate
 * re-values every snapshot day `>= earliestDay` for portfolios involving the
 * quote currency, so those snapshots must be evicted.
 */
export const FX_INGESTED_EVENT = 'historical.fx.ingested';

export interface FxIngestedEvent {
  /** Quote currency of the USD/quote pair the rates were written under. */
  quote: string;
  /** Earliest rate date (UTC `YYYY-MM-DD`) ingested in this run. */
  earliestDay: string;
}

/**
 * Emitted after one or more daily crypto price points
 * (`crypto_price_history`) are ingested for an internal crypto asset.
 * Consumed by portfolio's `NavFactEvictionListener` (same staleness rationale
 * as `FxIngestedEvent`).
 */
export const CRYPTO_INGESTED_EVENT = 'historical.crypto.ingested';

export interface CryptoIngestedEvent {
  /** The internal `CryptoAsset.id` the prices were written under. */
  cryptoAssetId: string;
  /** Earliest price date (UTC `YYYY-MM-DD`) ingested in this run. */
  earliestDay: string;
}
