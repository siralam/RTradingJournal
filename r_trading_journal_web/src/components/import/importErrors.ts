import type { TFunction } from 'i18next';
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
