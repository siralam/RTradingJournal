import { describe, it, expect } from 'vitest';
import { ApiError, errorReferenceCode } from './client';

describe('errorReferenceCode', () => {
  it('returns undefined for non-ApiError values', () => {
    expect(errorReferenceCode(new Error('boom'))).toBeUndefined();
    expect(errorReferenceCode('boom')).toBeUndefined();
    expect(errorReferenceCode(undefined)).toBeUndefined();
    expect(errorReferenceCode(null)).toBeUndefined();
    expect(errorReferenceCode({ status: 500 })).toBeUndefined();
  });

  it('returns undefined when the status is missing / non-positive', () => {
    // Defensive: a real fetch failure throws before an ApiError with a status
    // exists, so we never want a bogus "Error · 0" pill.
    expect(
      errorReferenceCode(new ApiError(0, 'Network error')),
    ).toBeUndefined();
    expect(
      errorReferenceCode(new ApiError(-1, 'Network error')),
    ).toBeUndefined();
  });

  it('falls back to the HTTP status token when there is no errorCode', () => {
    expect(errorReferenceCode(new ApiError(503, 'Service Unavailable'))).toBe(
      '503',
    );
    expect(errorReferenceCode(new ApiError(500, 'Internal Server Error'))).toBe(
      '500',
    );
  });

  it('surfaces a known public errorCode when the backend sends one', () => {
    const err = new ApiError(503, 'FX rates unavailable', {
      errorCode: 'FX_RATES_UNAVAILABLE',
      statusCode: 503,
    });
    expect(errorReferenceCode(err)).toBe('FX_RATES_UNAVAILABLE');
  });

  // Security guarantee: the function must never widen to leak the server
  // message, nested details, or a stack trace into the user-facing pill.
  it('never leaks the server message — only the status token', () => {
    const err = new ApiError(
      500,
      'TypeError: cannot read property x of undefined',
      {
        message: 'TypeError: cannot read property x of undefined',
        stack: 'at PrismaService.query (/app/src/...)',
        statusCode: 500,
      },
    );
    const out = errorReferenceCode(err);
    expect(out).toBe('500');
    expect(out).not.toContain('TypeError');
    expect(out).not.toContain('Prisma');
  });

  it('ignores a non-string errorCode and falls back to the status', () => {
    const err = new ApiError(409, 'Conflict', { errorCode: 42 });
    expect(errorReferenceCode(err)).toBe('409');
  });

  it('ignores a non-object details body and falls back to the status', () => {
    const err = new ApiError(400, 'Bad Request', 'plain string body');
    expect(errorReferenceCode(err)).toBe('400');
  });
});
