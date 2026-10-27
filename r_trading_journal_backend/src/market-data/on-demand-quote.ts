/**
 * The rules for an **on-demand quote**: the price one user asks for by hand
 * (`GET /market/ticker/stock/:ticker`, `GET /market/ticker/crypto/:ticker`),
 * for an asset that may be held by nobody.
 *
 * The shared live cache (`price:*`, see `stock-price-cache.ts`) is refreshed
 * only for HELD assets and keeps a record for 7 days. So a record there can be
 * days old (the asset was sold, or its market is closed), and an asset nobody
 * holds has no record at all. An on-demand quote therefore:
 *
 *  - serves a shared record only when it was fetched inside the window below;
 *  - otherwise asks the provider, and keeps the answer under its OWN key
 *    (`quote:*`) for the same window.
 *
 * An on-demand quote is not written to the shared cache. Nothing would
 * refresh it there, so it would sit for 7 days looking like a live price to
 * every reader of that cache (the dashboard, position create, the
 * provisional-close writer, the stale-price alarm).
 *
 * One exception: `POST /positions` may reuse a fresh quote for the listing it
 * is adding, to skip a second provider call
 * (`StockRefreshService.checkListingForNewPosition`). It writes the quote to
 * the shared cache only AFTER the position is saved. From then on the listing
 * is held, so the refresh loop keeps that record current, and the reason
 * above no longer applies.
 */

/**
 * How old a quote may be and still be served, and how long an on-demand quote
 * is kept. One number on purpose: the two must not drift apart.
 */
export const ON_DEMAND_QUOTE_FRESH_SECONDS = 5 * 60;

/** Redis key of a stock listing's on-demand quote. Pass a listing symbol
 * (`stockListingSymbol`), never a typed ticker. */
export const onDemandStockQuoteKey = (listingSymbol: string): string =>
  `quote:STOCK:${listingSymbol}`;

/** Redis key of a crypto asset's on-demand quote, by its internal id. */
export const onDemandCryptoQuoteKey = (cryptoAssetId: string): string =>
  `quote:CRYPTO:${cryptoAssetId}`;

/**
 * Whether a record fetched at `updatedAt` is still fresh enough to serve.
 *
 * `updatedAt` is when WE last reached the provider. A missing or unreadable
 * time is "not fresh": the age is unknown, and an unknown age must never pass
 * as a recent one. A time a little in the future (clock skew between two
 * instances) is fresh; one further ahead than the window is a broken record,
 * and is not.
 */
export function isQuoteFresh(
  updatedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!updatedAt) return false;
  const fetchedAtMs = new Date(updatedAt).getTime();
  if (Number.isNaN(fetchedAtMs)) return false;
  return (
    Math.abs(now.getTime() - fetchedAtMs) <=
    ON_DEMAND_QUOTE_FRESH_SECONDS * 1000
  );
}

/**
 * Whether a `:ticker` path value may be looked up. Deliberately loose — real
 * listing symbols contain dots, dashes and even spaces (`NOVO B.CO`) — it
 * only refuses what no symbol is: control characters (a line break would
 * forge a log line) and absurd lengths.
 */
export function isLookupSymbol(value: string): boolean {
  // \p{Cc} = control characters; \p{Zl} / \p{Zp} = the line and paragraph
  // separators, which also break a line.
  return /^[^\p{Cc}\p{Zl}\p{Zp}]{1,32}$/u.test(value);
}
