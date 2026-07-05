/**
 * Single source of truth for the **live stock price** Redis cache key + TTL.
 *
 * The key format and TTL are a byte-identical must-match invariant shared by the
 * writer (`StockRefreshService`) and every reader/healer (notably
 * `LivePriceReconcileListener`): a divergent prefix or TTL is a silent
 * total-miss, not a loud failure. Keep them here, never re-hardcoded at a call
 * site.
 *
 * NOTE: the *record shape* (`CachedStockPrice`) is deliberately NOT centralised
 * here yet — the existing read interface (`MarketDataService`) and the writer's
 * object literal already diverge (the reader omits `assetType` / `updatedAt`).
 * Reconciling them into one canonical type is a deferred cleanup (stable
 * shape, low drift risk) — do it on the next touch of these interfaces.
 */

/** 7 days. A long safety TTL re-applied on every write — not a freshness gate
 * (freshness is the cached `updatedAt`, governed by the refresh interval); it
 * only auto-reaps keys for tickers nobody holds anymore. */
export const STOCK_PRICE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

/** Redis key for a ticker's live stock price snapshot: `price:STOCK:<ticker>`. */
export const stockPriceCacheKey = (ticker: string): string =>
  `price:STOCK:${ticker}`;
