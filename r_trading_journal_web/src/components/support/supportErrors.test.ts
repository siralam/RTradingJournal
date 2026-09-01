import { describe, expect, it } from 'vitest';
import { ApiError } from '../../utils/api';
import { supportErrorKey } from './supportErrors';

const apiError = (status: number, errorCode?: string) =>
  new ApiError(status, 'boom', errorCode ? { errorCode } : undefined);

describe('supportErrorKey', () => {
  it('names the rate limit by STATUS — the throttler sends no errorCode', () => {
    // 429 is raised by the guard before the body is parsed, so there is no
    // errorCode to switch on. Getting this wrong shows the generic message
    // for the one failure the user can actually act on by waiting.
    expect(supportErrorKey(apiError(429))).toBe('support.error.rateLimited');
  });

  it('maps each server errorCode to its own message', () => {
    expect(supportErrorKey(apiError(413, 'UPLOAD_TOO_LARGE'))).toBe(
      'support.error.tooLarge',
    );
    expect(supportErrorKey(apiError(400, 'UNSUPPORTED_IMAGE_TYPE'))).toBe(
      'support.error.unsupportedImage',
    );
    expect(supportErrorKey(apiError(400, 'INVALID_FIELDS'))).toBe(
      'support.error.invalidFields',
    );
  });

  it('falls back to the generic message for an unknown code', () => {
    expect(supportErrorKey(apiError(400, 'SOMETHING_NEW'))).toBe(
      'support.error.generic',
    );
    expect(supportErrorKey(apiError(500))).toBe('support.error.generic');
  });

  it('handles a non-API failure (a dropped connection) without throwing', () => {
    expect(supportErrorKey(new Error('network down'))).toBe(
      'support.error.generic',
    );
    expect(supportErrorKey(undefined)).toBe('support.error.generic');
  });
});
