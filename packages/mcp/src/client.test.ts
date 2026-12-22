import { describe, expect, it, vi } from 'vitest';
import { encodePathSegment, RtjApiClient, RtjApiError } from './client.js';
import type { McpConfig } from './config.js';

const TOKEN = `rtj_${'b'.repeat(64)}`;
const CONFIG: McpConfig = {
  apiBase: 'https://api.rtradingjournal.com',
  apiToken: TOKEN,
  timeoutMs: 5_000,
};

describe('encodePathSegment', () => {
  it('encodes safe symbols and rejects traversal or separators', () => {
    expect(encodePathSegment('2828.HK', 'ticker')).toBe('2828.HK');
    expect(encodePathSegment('NOVO B.CO', 'ticker')).toBe('NOVO%20B.CO');

    for (const bad of [
      '',
      '  ',
      '.',
      '..',
      '../admin',
      'a/b',
      'a\\b',
      'a\0b',
    ]) {
      expect(() => encodePathSegment(bad, 'id')).toThrow('Invalid id');
    }
  });
});

describe('RtjApiClient', () => {
  it('sends Bearer token, redirect=error, query params, and parses JSON, empty 200, and 204 responses', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ nav: '1000.50' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(new Response('', { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const client = new RtjApiClient(CONFIG, fetchMock);
    const data = await client.requestJson<{ nav: string }>(
      'GET',
      '/export/transactions',
      { query: { types: ['transactions', 'cashflows'], format: 'json' } },
    );

    expect(data).toEqual({ nav: '1000.50' });
    const [url, init] = fetchMock.mock.calls[0];
    const href =
      typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    expect(href).toBe(
      'https://api.rtradingjournal.com/export/transactions?types=transactions%2Ccashflows&format=json',
    );
    expect(init?.redirect).toBe('error');
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${TOKEN}`,
    );

    expect(await client.requestJson<void>('GET', '/empty')).toBeUndefined();
    expect(
      await client.requestJson<void>('DELETE', '/positions/pos-1'),
    ).toBeUndefined();
  });

  it('reads CSV text responses cleanly and rejects malformed JSON on 200', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('date (UTC),nav\r\n2026-12-22,100\r\n', {
          status: 200,
          headers: { 'content-type': 'text/csv; charset=utf-8' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(`<html>unexpected ${TOKEN}</html>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );
    const client = new RtjApiClient(CONFIG, fetchMock);
    const csv = await client.requestText('GET', '/export/performance', {
      query: { format: 'csv' },
      accept: 'text/csv',
    });
    expect(csv).toContain('date (UTC),nav');

    let caught: unknown;
    try {
      await client.requestJson('GET', '/portfolio/nav');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(RtjApiError);
    expect((caught as RtjApiError).message).toContain('non-JSON body');
    expect((caught as RtjApiError).message).not.toContain(TOKEN);
  });

  it('surfaces JSON, malformed-JSON, and HTML HTTP errors, validates Retry-After, and redacts token in message and errorCode', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            message: ['bad field'],
            errorCode: `ERR_${TOKEN}`,
          }),
          {
            status: 400,
            headers: { 'content-type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(`{broken json ${TOKEN}`, {
          status: 500,
          headers: { 'content-type': 'application/json', 'retry-after': '-5' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(`<html>502 Bad Gateway ${TOKEN}</html>`, {
          status: 502,
          headers: { 'content-type': 'text/html', 'retry-after': '30' },
        }),
      );

    const client = new RtjApiClient(CONFIG, fetchMock);

    let err400: unknown;
    try {
      await client.requestJson('POST', '/positions', { body: {} });
    } catch (e) {
      err400 = e;
    }
    expect(err400).toBeInstanceOf(RtjApiError);
    expect((err400 as RtjApiError).status).toBe(400);
    expect((err400 as RtjApiError).errorCode).toBe('ERR_[REDACTED]');

    let err500: unknown;
    try {
      await client.requestJson('GET', '/portfolio/nav');
    } catch (e) {
      err500 = e;
    }
    expect(err500).toBeInstanceOf(RtjApiError);
    const e500 = err500 as RtjApiError;
    expect(e500.retryAfterSec).toBeUndefined();
    expect(e500.message).toContain('{broken json [REDACTED]');
    expect(e500.message).not.toContain(TOKEN);

    let err502: unknown;
    try {
      await client.requestJson('GET', '/portfolio/nav');
    } catch (e) {
      err502 = e;
    }
    expect(err502).toBeInstanceOf(RtjApiError);
    const e502 = err502 as RtjApiError;
    expect(e502.status).toBe(502);
    expect(e502.retryAfterSec).toBe(30);
    expect(e502.message).not.toContain(TOKEN);
    expect(e502.message).toContain('[REDACTED]');
    expect(e502.message).toContain('retry after 30s');
  });

  it('wraps fetch transport failures and streaming body errors with cause and redaction', async () => {
    const causeErr = new Error(`ECONNREFUSED ${TOKEN}`);
    const fetchErr = new TypeError('fetch failed', { cause: causeErr });
    const streamErr = new Error(`stream aborted ${TOKEN}`);
    const badBodyResponse = {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => Promise.reject(streamErr),
    } as unknown as Response;

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(fetchErr)
      .mockResolvedValueOnce(badBodyResponse);

    const client = new RtjApiClient(CONFIG, fetchMock);

    let netErr: unknown;
    try {
      await client.requestJson('GET', '/portfolio/nav');
    } catch (e) {
      netErr = e;
    }
    expect(netErr).toBeInstanceOf(RtjApiError);
    expect((netErr as RtjApiError).message).toContain(
      'ECONNREFUSED [REDACTED]',
    );
    expect((netErr as RtjApiError).message).not.toContain(TOKEN);

    let bodyErr: unknown;
    try {
      await client.requestText('GET', '/export/performance');
    } catch (e) {
      bodyErr = e;
    }
    expect(bodyErr).toBeInstanceOf(RtjApiError);
    expect((bodyErr as RtjApiError).message).toContain(
      'stream aborted [REDACTED]',
    );
    expect((bodyErr as RtjApiError).message).not.toContain(TOKEN);
  });
});
