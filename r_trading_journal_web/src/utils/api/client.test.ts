import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError, apiClient, errorReferenceCode } from './client';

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

describe('apiClient — request body handling', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetchOk(): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('passes a FormData body through and does NOT set Content-Type (browser sets the boundary)', async () => {
    const fetchMock = stubFetchOk();
    const form = new FormData();
    form.append('file', new Blob(['a,b\n1,2\n']), 'x.csv');
    form.append('timezone', 'UTC');

    await apiClient('/import/csv', { method: 'POST', body: form });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body).toBe(form);
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('JSON-stringifies a plain object body and sets the JSON Content-Type', async () => {
    const fetchMock = stubFetchOk();

    await apiClient('/x', { method: 'POST', body: { a: 1 } });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
  });
});
