import { ApiError, apiErrorCode } from '../../utils/api';

/**
 * The intake failures this client has distinct copy for. The endpoint also
 * defines TOO_MANY_PARTS, MALFORMED_MULTIPART and EXPECTED_MULTIPART; they
 * are deliberately absent, because a well-behaved client cannot produce them
 * and they fall to the generic message like any unrecognised code.
 *
 * The client switches on the code, never on the server's message — that text
 * is English-only and not meant for display.
 */
type SupportErrorCode =
  | 'INVALID_FIELDS'
  | 'UPLOAD_TOO_LARGE'
  | 'UNSUPPORTED_IMAGE_TYPE';

/** i18n key under `support.error.*` for a failed submission. */
export function supportErrorKey(error: unknown): string {
  if (!(error instanceof ApiError)) return 'support.error.generic';

  // Rate limiting has no errorCode of its own — it is the throttler's 429,
  // raised before the body is even parsed.
  if (error.status === 429) return 'support.error.rateLimited';

  switch (apiErrorCode(error) as SupportErrorCode | undefined) {
    case 'UPLOAD_TOO_LARGE':
      return 'support.error.tooLarge';
    case 'UNSUPPORTED_IMAGE_TYPE':
      return 'support.error.unsupportedImage';
    case 'INVALID_FIELDS':
      return 'support.error.invalidFields';
    default:
      return 'support.error.generic';
  }
}
