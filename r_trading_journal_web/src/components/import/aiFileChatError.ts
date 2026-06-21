import type { TFunction } from 'i18next';
import { ApiError } from '../../utils/api';

/**
 * Map an AI file-chat failure (`/import/ai/sessions*`) to a friendly, translated
 * line. The client validates file type/size/count BEFORE sending, so most 4xx
 * codes here are defensive — but a corrupt xlsx (`MALFORMED_XLSX`), a file that
 * expands past the converted-text cap (`CONVERTED_TOO_LARGE`), or a workbook the
 * server's xlsx hardening rejects (`XLSX_TOO_LARGE` by declared decompressed size,
 * `XLSX_TOO_COMPLEX` by row/cell/char cap or parse timeout) genuinely reach the
 * user, so those get a specific line. 409 (a WIP import already exists) and 429/
 * 503 reuse shared keys; everything else (incl. 502 upstream) falls through to
 * the generic line. (Note: the component handles 409/404 by resyncing/exiting
 * BEFORE this mapper runs; the 409 line is the fallback.) Extracted so the
 * mapping is unit-testable away from the component.
 */
export function aiFileChatErrorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return t('import.ai.error.rateLimited');
    if (error.status === 503) return t('import.ai.error.unavailable');
    if (error.status === 409) {
      const code = (error.details as { errorCode?: string } | null)?.errorCode;
      // The component handles IMPORT_SESSION_EXISTS by resyncing BEFORE this
      // mapper; the other 409s reach here. CONVERSATION_TOO_LONG = the chat hit
      // its turn cap; EXTRACTION_IN_PROGRESS = a turn is still running.
      if (code === 'CONVERSATION_TOO_LONG')
        return t('import.ai.error.conversationTooLong');
      if (code === 'EXTRACTION_IN_PROGRESS') return t('import.ai.error.busy');
      return t('import.ai.error.sessionExists');
    }
    if (error.status === 400 || error.status === 413) {
      const code = (error.details as { errorCode?: string } | null)?.errorCode;
      switch (code) {
        case 'UPLOAD_TOO_LARGE':
        case 'CONVERTED_TOO_LARGE':
        case 'FILE_TOO_LARGE':
        case 'XLSX_TOO_LARGE':
          return t('import.ai.fileError.tooLarge');
        case 'XLSX_TOO_COMPLEX':
          return t('import.ai.fileError.tooComplex');
        case 'TOO_MANY_FILES':
          return t('import.ai.fileError.tooMany');
        case 'UNSUPPORTED_FILE_TYPE':
          return t('import.ai.fileError.unsupported');
        case 'MISSING_FILES':
          return t('import.ai.fileError.missing');
        case 'EMPTY_FILE':
        case 'MALFORMED_XLSX':
          return t('import.ai.fileError.unreadable');
        default:
          return t('import.ai.error.generic');
      }
    }
  }
  return t('import.ai.error.generic');
}
