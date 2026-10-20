/**
 * Single source of truth for the **live stock price** Redis cache: key, TTL,
 * record shape, and the one safe way to read a stored record back.
 *
 * The key format and TTL are a byte-identical must-match invariant shared by the
 * writer (`StockRefreshService`) and every reader/healer (notably
 * `LivePriceReconcileListener`): a divergent prefix or TTL is a silent
 * total-miss, not a loud failure. Keep them here, never re-hardcoded at a call
 * site.
 *
 * The *record shape* used to be declared three times (the writer's untyped
 * object literal, `MarketDataService`, `LivePriceReconcileListener`) and kept
 * aligned by a "keep this in sync" comment. Adding `providerAsOf` was the
 * "next touch" that cleanup was waiting for: a cross-file invariant policed by
 * a comment instead of a type is exactly the shape of bug this cache cannot
 * afford, because every mismatch reads as absent data rather than as an error.
 */

/** 7 days. A long safety TTL re-applied on every write — not a freshness gate
 * (freshness is the cached `updatedAt` / `providerAsOf`, governed by the
 * refresh interval); it only auto-reaps keys for tickers nobody holds anymore. */
export const STOCK_PRICE_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * The symbol that names ONE listing: `canonicalSymbol ?? ticker`.
 *
 * `Position.ticker` is what the user typed (`SHOP`); `canonicalSymbol` is the
 * listing they picked (`SHOP.TO` or `SHOP`). The live cache is shared by every
 * user, so it must be keyed on the listing: keyed on the typed ticker, two
 * listings of one symbol shared one price, and one of them was valued with the
 * other's price in the wrong currency (ADR-76 amendment). This is also the
 * `stock_price_history` key, so the live price and the stored history of a
 * listing always carry the same name.
 */
export const stockListingSymbol = (entry: {
  ticker: string;
  canonicalSymbol?: string | null;
}): string => entry.canonicalSymbol ?? entry.ticker;

/**
 * Redis key for a listing's live stock price snapshot:
 * `price:STOCK:<listing symbol>`. Pass a `stockListingSymbol(...)` result,
 * never a typed ticker.
 */
export const stockPriceCacheKey = (listingSymbol: string): string =>
  `price:STOCK:${listingSymbol}`;

/**
 * The canonical live-price record.
 *
 * Every field is **required and nullable**, deliberately — not optional. An
 * all-optional type cannot detect a dropped field, which is the exact failure
 * this consolidation exists to prevent: the heal path rebuilds the record from
 * scratch rather than spreading it, so a field silently missing from that
 * literal is indistinguishable from absent data at every reader. Required-plus-
 * nullable makes that a compile error instead of a comment asking the next
 * author to remember (the project's "automate invariants, don't rely on
 * memory" rule).
 *
 * `null` therefore always means "we do not have this", never "not written yet".
 * Raw JSON off the wire is `unknown` and reaches this shape only through
 * `parseCachedStockPrice` — there is no optional variant to cast to.
 */
export interface StockPriceRecord {
  /** The symbol shown for this record. Written as the listing symbol today; a
   * record from before the ADR-76 amendment holds the TYPED ticker. Do not use
   * it to decide which listing the price belongs to — use `listing`. */
  ticker: string;
  /**
   * The listing this price belongs to (`stockListingSymbol`), written by every
   * current writer. `null` = a record written before the ADR-76 amendment,
   * when the key was the typed ticker: such a record under `price:STOCK:SHOP`
   * may hold ANOTHER listing's price (e.g. SHOP.TO's, in CAD), and nothing
   * else in the record can tell. A consumer that must be sure of the listing —
   * the provisional-close writer — refuses a `null` or a mismatch.
   */
  listing: string | null;
  /** `null` only for a record written before the field existed — a record
   * claiming a different asset type never parses (see `parseCachedStockPrice`). */
  assetType: 'STOCK' | null;
  price: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  previousClose: number | null;
  /** Absolute / percent change. `changePercent` is a percent figure (0.95 =
   * 0.95%); the egress boundary converts it to a decimal-string fraction. */
  change: number | null;
  changePercent: number | null;
  latestTradingDay: string | null;
  /**
   * When WE last reached the provider. Drives "last fetched" display and the
   * cache's own liveness. **Not** a statement about the price's vintage: the
   * refresh loop rewrites this every 60s even when the provider is serving a
   * frozen or pre-open (prior-session) price.
   */
  updatedAt: string | null;
  /**
   * When the PROVIDER says the price was printed — the honest vintage, and the
   * only field that can distinguish "this is today's close" from "this is
   * Friday's close served during Monday's pre-open". Named to match the same
   * split on `FxRate` (`updatedAt` = when we fetched, `providerAsOf` = when the
   * provider published).
   *
   * Verified 2026-09-12 while all markets were closed: Yahoo
   * `meta.regularMarketTime` and Finnhub `t` both reported the prior session's
   * close instant (2026-09-11 20:00 UTC for US names), not the wall clock.
   *
   * `null` means the vintage is unknown, and covers THREE populations, which
   * this field cannot tell apart: a provider that supplied none (now more
   * common, since fabricating `Date.now()` was removed), a record written
   * before this field existed, and a record from a writer that does not set it.
   * A consumer that needs a real print instant must treat null as a skip and
   * must never substitute "now".
   *
   * **Day-granular in one case.** The off-hours heal writes a settled close and
   * anchors this to that close's day at 00:00:00Z. The DAY is a fact; the
   * time-of-day is not — the close was not printed at midnight UTC. Read this
   * through `liveTradingDayUtc` (day granularity), never as an instant: minute
   * 0 falls *inside* the session window of a midnight-wrapping venue (ASX/NZX),
   * so an instant-level "was this printed mid-session?" test would answer yes
   * for a value that is really just a date.
   */
  providerAsOf: string | null;
}

/**
 * The ONLY way to turn a stored cache entry into a `StockPriceRecord`.
 *
 * Normalises **absent** to `null`. A field has two distinct "missing" states —
 * the provider gave none (written as `null` by the current build) and the
 * record predates the field entirely (`undefined`) — and collapsing them here
 * keeps every consumer on one check. Left uncollapsed, `undefined` reaches call
 * sites and fails in the worst way available: `new Date(undefined)` is an
 * Invalid Date whose `.toISOString()` throws.
 *
 * Do not cast raw JSON to `StockPriceRecord` instead of calling this. The cast
 * would assert normalisation that has not happened, and a `ticker` typed
 * `string` could be `undefined` at runtime.
 *
 * Note the TTL is re-applied on every write and the refresh queue only enqueues
 * tickers whose market is open, so a pre-deploy record can legitimately survive
 * the full 7 days (a multi-day market holiday, or a ticker whose position was
 * deleted). "Old records age out quickly" is NOT a safe assumption.
 *
 * Returns `null` for malformed JSON or a record with no usable `ticker` —
 * callers treat that as a cache miss.
 */
export function parseCachedStockPrice(raw: string): StockPriceRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const r = parsed as Record<string, unknown>;
  if (typeof r.ticker !== 'string' || r.ticker === '') return null;
  // `assetType` is a DISCRIMINANT, not an observation: it says whether this
  // record is of this type at all. Absent is tolerated (records predating the
  // field), but a record under a `price:STOCK:*` key claiming to be something
  // else is rejected rather than parsed with a null discriminant — otherwise a
  // wrong-shaped record is laundered into a STOCK DTO by the caller, which
  // hardcodes `assetType: 'STOCK'` on egress.
  if (r.assetType !== undefined && r.assetType !== 'STOCK') return null;

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v !== '' ? v : null;

  return {
    ticker: r.ticker,
    listing: str(r.listing),
    assetType: r.assetType === 'STOCK' ? 'STOCK' : null,
    price: num(r.price),
    open: num(r.open),
    high: num(r.high),
    low: num(r.low),
    volume: num(r.volume),
    previousClose: num(r.previousClose),
    change: num(r.change),
    changePercent: num(r.changePercent),
    latestTradingDay: str(r.latestTradingDay),
    updatedAt: str(r.updatedAt),
    providerAsOf: str(r.providerAsOf),
  };
}
