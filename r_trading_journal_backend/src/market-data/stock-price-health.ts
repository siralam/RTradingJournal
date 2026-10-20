/**
 * Per-listing FETCH-FAILURE record for the live stock refresh.
 *
 * The refresh loop writes one of these when fetching a listing's live price
 * fails, and deletes it when a fetch succeeds. So the record exists only
 * while a listing is in an unbroken run of failures (one "episode"), and
 * `firstFailedAt` is when that run started.
 *
 * The stale-price alarm only READS it, for two things:
 *  - the WHY in the alert email (last error, how many failures, since when);
 *  - telling a dead listing (failing for days — delisted, renamed) apart from
 *    a fresh problem, so a dead listing does not email every day forever.
 * The alarm keeps its own state in a separate key (`stale-price-alarm.ts`), so
 * this record has one writer (the refresh loop) and nothing can bring back a
 * record a success just deleted.
 *
 * A listing the loop never TRIED (rate limit, stuck loop) has no record —
 * that absence is itself a diagnostic ("never attempted").
 *
 * Key: same listing identity as the price key (`stockListingSymbol`).
 */

/** Which provider the loop used for this listing (routing rules: symbol-venue.ts). */
export type StockQuoteProvider = 'FINNHUB' | 'YAHOO';

export interface StockPriceHealthRecord {
  /** Start of the current unbroken run of failures (ISO). */
  firstFailedAt: string;
  /** Most recent failure (ISO). */
  lastFailedAt: string;
  /** Failures in this run. */
  failCount: number;
  /** Short, redacted error message of the most recent failure. */
  lastError: string;
  provider: StockQuoteProvider;
}

/** Long enough to survive a weekend or a long holiday closure (no fetch is
 * tried while a market is closed, so the record is not refreshed then); short
 * enough that a listing nobody holds any more disappears by itself. */
export const STOCK_PRICE_HEALTH_TTL_SECONDS = 7 * 24 * 60 * 60;

const MAX_ERROR_LENGTH = 200;

export function stockPriceHealthKey(listing: string): string {
  return `price_health:STOCK:${listing}`;
}

/**
 * Turn a thrown value into a short message that is safe to log and to email.
 * Only the message is kept (never a stack or a `cause`). The value of any
 * parameter whose name contains `token`, `key` or `secret` (`token=`,
 * `apikey=`, `x_api_key=`, also URL-encoded `token%3D`) is hidden, as is a
 * `Bearer` value, because Finnhub carries its API key in the request URL and a
 * future error message could include that URL.
 */
export function describeFetchError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = raw
    .replace(
      /([\w-]*(?:token|key|secret)[\w-]*)(=|%3D)[^&\s"']+/gi,
      '$1$2[redacted]',
    )
    .replace(/(bearer\s+)[^\s"']+/gi, '$1[redacted]');
  return redacted.length > MAX_ERROR_LENGTH
    ? `${redacted.slice(0, MAX_ERROR_LENGTH)}…`
    : redacted;
}

/**
 * The record after one more failure. Keeps `firstFailedAt` from the existing
 * record (same run); starts a new run when there is none.
 */
export function nextFailureRecord(
  existing: StockPriceHealthRecord | null,
  error: unknown,
  provider: StockQuoteProvider,
  now: Date,
): StockPriceHealthRecord {
  const at = now.toISOString();
  return {
    firstFailedAt: existing?.firstFailedAt ?? at,
    lastFailedAt: at,
    failCount: (existing?.failCount ?? 0) + 1,
    lastError: describeFetchError(error),
    provider,
  };
}

/** Parse a stored record; anything malformed counts as "no record". */
export function parseStockPriceHealth(
  raw: string | null,
): StockPriceHealthRecord | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  const isIso = (v: unknown): v is string =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v));
  if (
    !isIso(r.firstFailedAt) ||
    !isIso(r.lastFailedAt) ||
    typeof r.failCount !== 'number' ||
    !Number.isInteger(r.failCount) ||
    r.failCount < 1 ||
    typeof r.lastError !== 'string' ||
    (r.provider !== 'FINNHUB' && r.provider !== 'YAHOO')
  ) {
    return null;
  }
  return {
    firstFailedAt: r.firstFailedAt,
    lastFailedAt: r.lastFailedAt,
    failCount: r.failCount,
    lastError: r.lastError,
    provider: r.provider,
  };
}
