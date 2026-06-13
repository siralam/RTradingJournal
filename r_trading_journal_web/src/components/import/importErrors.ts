import type { TFunction } from 'i18next';
import type { ImportRowError } from '../../types';
import { ApiError } from '../../utils/api';

export interface ImportFileErrorInfo {
  /** Machine code (e.g. `MALFORMED_CSV`), or `UNKNOWN` for an unrecognised shape. */
  code: string;
  /** Optional machine detail (e.g. an offending column name) for interpolation. */
  detail?: string;
}

/** File-level error codes the backend returns from `POST /import/csv`. */
const KNOWN_FILE_ERROR_CODES = new Set([
  'EXPECTED_MULTIPART',
  'MISSING_FILE',
  'MISSING_TIMEZONE',
  'INVALID_POSITION_MATCHING',
  'INVALID_TIMEZONE',
  'MISSING_REQUIRED_COLUMN',
  'UNKNOWN_COLUMN',
  'DUPLICATE_COLUMN',
  'MALFORMED_CSV',
  'EMPTY_FILE',
  'UPLOAD_TOO_LARGE',
  'TOO_MANY_ROWS',
  'FINNHUB_RATE_LIMITED',
]);

/**
 * Extract the `{ errorCode, detail }` envelope a file-level upload failure
 * carries (a NestJS exception body lands on `ApiError.details`). Returns
 * `{ code: 'UNKNOWN' }` for any other shape so the caller always has a code.
 */
export function parseImportFileError(error: unknown): ImportFileErrorInfo {
  if (
    error instanceof ApiError &&
    error.details &&
    typeof error.details === 'object'
  ) {
    const body = error.details as { errorCode?: unknown; detail?: unknown };
    if (typeof body.errorCode === 'string') {
      return {
        code: body.errorCode,
        detail: typeof body.detail === 'string' ? body.detail : undefined,
      };
    }
  }
  return { code: 'UNKNOWN' };
}

/**
 * Localized message for a file-level import error. Unknown codes fall back to a
 * generic message that still surfaces the machine code, so nothing is silently
 * swallowed.
 */
export function importFileErrorMessage(
  t: TFunction,
  info: ImportFileErrorInfo,
): string {
  if (KNOWN_FILE_ERROR_CODES.has(info.code)) {
    return t(`import.fileError.${info.code}`, { detail: info.detail ?? '' });
  }
  return t('import.fileError.generic', { code: info.code });
}

/** Content/file-level codes the validate worker stores in `failureReason` on a
 * VALIDATION_FAILED session (the parser-raised codes — "fix your file"). */
const CONTENT_FAILURE_CODES = new Set([
  'MISSING_REQUIRED_COLUMN',
  'UNKNOWN_COLUMN',
  'DUPLICATE_COLUMN',
  'MALFORMED_CSV',
  'EMPTY_FILE',
  'TOO_MANY_ROWS',
]);

/** Lifecycle `failureReason` codes (validation + commit) that have their own
 * copy under `import.failure.*`. */
const LIFECYCLE_FAILURE_CODES = new Set([
  'VALIDATION_TIMED_OUT',
  'VALIDATION_INTERRUPTED',
  'VALIDATION_FAILED',
  'MERGE_TARGET_GONE',
  'COMMIT_INTERRUPTED',
  'COMMIT_FAILED',
]);

/**
 * Localized message for a session's `failureReason` (the code stored on a
 * VALIDATION_FAILED or FAILED session). Content codes reuse the `fileError.*`
 * copy ("fix your file"); lifecycle codes use `failure.*` ("try again");
 * anything else falls back to a generic line that still surfaces the code.
 */
export function importFailureMessage(
  t: TFunction,
  failureReason: string | null,
): string {
  // No code at all → a code-free line (never a dangling "(code )").
  if (!failureReason) return t('import.failure.noReason');
  if (CONTENT_FAILURE_CODES.has(failureReason)) {
    // detail (e.g. the offending column) isn't carried on the session; the copy
    // degrades gracefully to an empty interpolation.
    return t(`import.fileError.${failureReason}`, { detail: '' });
  }
  if (LIFECYCLE_FAILURE_CODES.has(failureReason)) {
    return t(`import.failure.${failureReason}`);
  }
  return t('import.failure.generic', { code: failureReason });
}

/** Row-level validation + resolution error codes (one localized line each).
 * Must stay in lockstep with the `import.rowError.*` i18n keys — a drift test
 * pins this mirror. */
export const KNOWN_ROW_ERROR_CODES = new Set([
  'MISSING_DATE',
  'INVALID_DATE_FORMAT',
  'FUTURE_DATE',
  'MISSING_SYMBOL',
  'MISSING_QUANTITY',
  'INVALID_QUANTITY',
  'ZERO_QUANTITY',
  'MISSING_PRICE',
  'INVALID_PRICE',
  'NEGATIVE_PRICE',
  'INVALID_FEES',
  'NEGATIVE_FEES',
  'INVALID_CURRENCY',
  'INVALID_ASSET_TYPE',
  'INVALID_DIRECTION',
  'DIRECTION_SIGN_CONFLICT',
  'INVALID_STOCK_SYMBOL',
  'UNKNOWN_CRYPTO_SYMBOL',
  'CRYPTO_ASSET_NOT_PRICEABLE',
]);

/**
 * Localized message for one staged-row error. `value` (the offending raw input)
 * is interpolated when the message uses it; unknown codes fall back to a generic
 * line that still surfaces the machine code.
 */
export function importRowErrorMessage(
  t: TFunction,
  err: ImportRowError,
): string {
  if (KNOWN_ROW_ERROR_CODES.has(err.code)) {
    return t(`import.rowError.${err.code}`, { value: err.value ?? '' });
  }
  return t('import.rowError.generic', { code: err.code });
}
