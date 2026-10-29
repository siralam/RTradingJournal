/**
 * Shared constants + machine error codes for the data-import feature
 * (IMPORT_DESIGN.md). Error codes are machine strings —
 * the frontend owns the localized copy (convention #15: don't model the API on
 * display).
 */

import { UTC_DATE_HEADER } from '../common/utc-date-header';

// Hard cap on data rows per import. Enforced by the parser after upload; a file
// over this is rejected (413) rather than partially imported.
export const MAX_IMPORT_ROWS = 20_000;

// Hard cap on the uploaded CSV file size. Enforced by @fastify/multipart at the
// transport layer (a larger file is rejected before it is buffered) AND as a
// belt-and-braces check on the buffered text length.
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MiB

// The preview returns at most this many rows (IMPORT_DESIGN.md §7): every
// failed row first (so the user sees what to fix), then valid rows filling the
// remainder. The full row set is still stored on the session for the commit.
export const PREVIEW_ROW_LIMIT = 500;

// Uncommitted sessions older than this are garbage-collected by the cleanup
// cron (IMPORT_DESIGN.md §9).
export const IMPORT_SESSION_TTL_DAYS = 7;

// Total budget the async validate worker waits for Finnhub symbol-resolution
// capacity before giving up. On a rate limit it WAITS (never marks a symbol
// invalid); only after this whole budget is exhausted does it fail with a
// RETRYABLE VALIDATION_TIMED_OUT (owner-set; decisions doc D-ratelimit).
export const VALIDATION_MAX_WAIT_MS = 24 * 60 * 60 * 1000; // 24 hours

// Canonical field names a parsed row maps onto. Header aliases (§3) normalise
// to these.
export const IMPORT_FIELDS = [
  'date',
  'symbol',
  'quantity',
  'price',
  'fees',
  'currency',
  'direction',
  'assetType',
  'remarks',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const REQUIRED_IMPORT_FIELDS: ImportField[] = [
  'date',
  'symbol',
  'quantity',
  'price',
];

/** A header as the alias table spells it: lower case, no spaces. */
export function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/\s+/g, '');
}

// Accepted header spellings → canonical field. Matching is case-insensitive and
// ignores whitespace; `transaction_cost` / `transactionCost` / `cost` are
// aliases for `fees`.
export const HEADER_ALIASES: Record<string, ImportField> = {
  date: 'date',
  symbol: 'symbol',
  ticker: 'symbol',
  quantity: 'quantity',
  qty: 'quantity',
  price: 'price',
  fees: 'fees',
  fee: 'fees',
  cost: 'fees',
  transactioncost: 'fees',
  transaction_cost: 'fees',
  currency: 'currency',
  direction: 'direction',
  side: 'direction',
  assettype: 'assetType',
  asset_type: 'assetType',
  remarks: 'remarks',
  remark: 'remarks',
  note: 'remarks',
  notes: 'remarks',
};

/**
 * Extra spellings for a file from the app's own export, which is known by
 * its `date (UTC)` header (`common/utc-date-header.ts`). Only such a file
 * gets them: a broker's "Transaction Type" column means something else
 * ("Bought", "Dividend Reinvest", …) and stays an ignored column there.
 * `transactionType` holds BUY / SELL / DIVIDEND / OTHERS: BUY and SELL import,
 * the others are rejected per row.
 */
export const EXPORT_HEADER_ALIASES: Record<string, ImportField> = {
  [normalizeHeader(UTC_DATE_HEADER)]: 'date',
  transactiontype: 'direction',
};

// Defaults (IMPORT_DESIGN.md §3).
export const DEFAULT_IMPORT_CURRENCY = 'USD';
export const DEFAULT_IMPORT_ASSET_TYPE = 'STOCK';
export const DEFAULT_IMPORT_FEES = '0';

// ── File-level failures (thrown, no session created) ────────────────────────
// NOTE: an unrecognised column is NOT here — those are dropped (ignored) and
// reported via ParsedCsv.ignoredColumns, never a file-level failure.
export const ImportFileError = {
  EMPTY_FILE: 'EMPTY_FILE',
  MALFORMED_CSV: 'MALFORMED_CSV',
  MISSING_REQUIRED_COLUMN: 'MISSING_REQUIRED_COLUMN',
  DUPLICATE_COLUMN: 'DUPLICATE_COLUMN',
  TOO_MANY_ROWS: 'TOO_MANY_ROWS',
} as const;
export type ImportFileErrorCode =
  (typeof ImportFileError)[keyof typeof ImportFileError];

// ── Row-level errors (attached to a staged row, preview shows them) ──────────
export const ImportRowError = {
  MISSING_DATE: 'MISSING_DATE',
  INVALID_DATE_FORMAT: 'INVALID_DATE_FORMAT',
  FUTURE_DATE: 'FUTURE_DATE',
  MISSING_SYMBOL: 'MISSING_SYMBOL',
  MISSING_QUANTITY: 'MISSING_QUANTITY',
  INVALID_QUANTITY: 'INVALID_QUANTITY',
  ZERO_QUANTITY: 'ZERO_QUANTITY',
  MISSING_PRICE: 'MISSING_PRICE',
  INVALID_PRICE: 'INVALID_PRICE',
  NEGATIVE_PRICE: 'NEGATIVE_PRICE',
  INVALID_FEES: 'INVALID_FEES',
  NEGATIVE_FEES: 'NEGATIVE_FEES',
  INVALID_CURRENCY: 'INVALID_CURRENCY',
  INVALID_ASSET_TYPE: 'INVALID_ASSET_TYPE',
  // `assetType=custom` is a REAL asset type (ADR-51) that import does not
  // support yet (no symbol resolution to run, and a manually-priced position
  // needs the user's intent for its name/price) — a dedicated code so the UI
  // can explain "not importable yet" instead of "not a valid type"
  // (deferred indefinitely — manual holdings are added via the add-position
  // dialog).
  CUSTOM_ASSET_IMPORT_UNSUPPORTED: 'CUSTOM_ASSET_IMPORT_UNSUPPORTED',
  INVALID_DIRECTION: 'INVALID_DIRECTION',
  // A BUY/LONG `direction` is paired with a negative `quantity` — the word says
  // buy but the sign says sell, so the intent is contradictory. (A SELL/SHORT
  // with a negative quantity is NOT a conflict — the sign agrees with it; §3.)
  DIRECTION_SIGN_CONFLICT: 'DIRECTION_SIGN_CONFLICT',
} as const;
export type ImportRowErrorCode =
  (typeof ImportRowError)[keyof typeof ImportRowError];

// ── Symbol-resolution errors (attached to a row AND its symbol card) ─────────
// Raised at preview time when a symbol cannot be turned into a priceable
// instrument. Provider-unavailable (Finnhub 503) is NOT here — it fails the
// whole upload as a retryable 503 with no session created.
export const ImportResolutionError = {
  INVALID_STOCK_SYMBOL: 'INVALID_STOCK_SYMBOL',
  // The symbol resolves to a real instrument, but only in a currency other than
  // the one the row declared (e.g. AAPL is USD-listed but the row says HKD).
  // Per-row, like INVALID_STOCK_SYMBOL — the symbol card carries `actualCurrency`
  // so the UI can name both currencies. Guards against currency-mismatched data.
  STOCK_CURRENCY_MISMATCH: 'STOCK_CURRENCY_MISMATCH',
  UNKNOWN_CRYPTO_SYMBOL: 'UNKNOWN_CRYPTO_SYMBOL',
  CRYPTO_ASSET_NOT_PRICEABLE: 'CRYPTO_ASSET_NOT_PRICEABLE',
} as const;
export type ImportResolutionErrorCode =
  (typeof ImportResolutionError)[keyof typeof ImportResolutionError];

// ── Validation failures (stored in failureReason on VALIDATION_FAILED) ───────
// A VALIDATION_FAILED session means the upload could not become a previewable
// session. The file/content codes above (ImportFileError — MISSING_REQUIRED_COLUMN,
// MALFORMED_CSV, EMPTY_FILE, TOO_MANY_ROWS, …) are also stored here verbatim;
// these are the resolution/lifecycle-specific ones the parser doesn't raise.
export const ImportValidationFailure = {
  // Symbol resolution exhausted the whole VALIDATION_MAX_WAIT_MS budget waiting
  // for Finnhub capacity. RETRYABLE — re-uploading off-peak will likely succeed.
  VALIDATION_TIMED_OUT: 'VALIDATION_TIMED_OUT',
  // The validate worker was killed mid-run (process restart). RETRYABLE — the
  // boot sweep flips orphaned VALIDATING sessions here.
  VALIDATION_INTERRUPTED: 'VALIDATION_INTERRUPTED',
  // Catch-all for an unexpected / transient system error during validation (a
  // provider outage, an unhandled error). RETRYABLE — re-uploading the same file
  // may succeed. NOTE: a "fix your file" problem is NOT this — those are the
  // file/content codes above (MISSING_REQUIRED_COLUMN, MALFORMED_CSV, …), which
  // the parser raises before resolution. So everything reaching this generic
  // bucket is a system condition, not bad user input.
  VALIDATION_FAILED: 'VALIDATION_FAILED',
} as const;
export type ImportValidationFailureCode =
  (typeof ImportValidationFailure)[keyof typeof ImportValidationFailure];

// ── Commit failures (stored in ImportSession.failureReason on FAILED) ────────
export const ImportCommitFailure = {
  // A staged MERGE target position no longer exists / was archived between
  // preview and commit (strict re-verify — never silently re-resolve).
  MERGE_TARGET_GONE: 'MERGE_TARGET_GONE',
  // Catch-all for an unexpected error during the commit transaction.
  COMMIT_FAILED: 'COMMIT_FAILED',
  // The commit worker was killed mid-run (process restart); the commit
  // transaction rolled back, so no data was written. The boot sweep flips
  // orphaned COMMITTING sessions here.
  COMMIT_INTERRUPTED: 'COMMIT_INTERRUPTED',
} as const;
export type ImportCommitFailureCode =
  (typeof ImportCommitFailure)[keyof typeof ImportCommitFailure];
