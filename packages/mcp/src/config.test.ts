import { describe, expect, it } from 'vitest';
import { DEFAULT_REQUEST_TIMEOUT_MS, loadConfig } from './config.js';

const VALID_TOKEN = `rtj_${'a'.repeat(64)}`;

describe('loadConfig', () => {
  it('accepts https URLs and loopback http URLs (localhost, 127.0.0.1, [::1]) and strips trailing slashes', () => {
    expect(
      loadConfig({
        RTJ_API_BASE: 'https://api.rtradingjournal.com///',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toEqual({
      apiBase: 'https://api.rtradingjournal.com',
      apiToken: VALID_TOKEN,
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    });

    expect(
      loadConfig({
        RTJ_API_BASE: 'http://localhost:3001/',
        RTJ_API_TOKEN: VALID_TOKEN,
        RTJ_REQUEST_TIMEOUT_MS: '15000',
      }),
    ).toEqual({
      apiBase: 'http://localhost:3001',
      apiToken: VALID_TOKEN,
      timeoutMs: 15_000,
    });

    expect(
      loadConfig({
        RTJ_API_BASE: 'http://127.0.0.1:3001',
        RTJ_API_TOKEN: VALID_TOKEN,
      }).apiBase,
    ).toBe('http://127.0.0.1:3001');

    expect(
      loadConfig({
        RTJ_API_BASE: 'http://[::1]:3001/',
        RTJ_API_TOKEN: VALID_TOKEN,
      }).apiBase,
    ).toBe('http://[::1]:3001');
  });

  it('rejects missing env vars, malformed URLs, non-http schemes, query/hash, non-loopback http, embedded creds, bad timeout, and bad tokens without leaking token', () => {
    expect(() => loadConfig({ RTJ_API_TOKEN: VALID_TOKEN })).toThrow(
      'RTJ_API_BASE is required',
    );
    expect(() =>
      loadConfig({ RTJ_API_BASE: 'https://api.rtradingjournal.com' }),
    ).toThrow('RTJ_API_TOKEN is required');
    expect(() =>
      loadConfig({ RTJ_API_BASE: 'not a url', RTJ_API_TOKEN: VALID_TOKEN }),
    ).toThrow('not a valid URL');
    expect(() =>
      loadConfig({
        RTJ_API_BASE: 'ftp://api.rtradingjournal.com',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toThrow('must use https://');
    expect(() =>
      loadConfig({
        RTJ_API_BASE: 'https://api.rtradingjournal.com?x=1',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toThrow('query parameters or a hash');
    expect(() =>
      loadConfig({
        RTJ_API_BASE: 'https://api.rtradingjournal.com#v1',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toThrow('query parameters or a hash');
    expect(() =>
      loadConfig({
        RTJ_API_BASE: 'http://api.rtradingjournal.com',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toThrow('must use https://');
    expect(() =>
      loadConfig({
        RTJ_API_BASE: 'https://user:pass@api.rtradingjournal.com',
        RTJ_API_TOKEN: VALID_TOKEN,
      }),
    ).toThrow('embedded credentials');

    const badSecret = 'rtj_SECRET_LEAK_CHECK';
    let caught = '';
    try {
      loadConfig({
        RTJ_API_BASE: 'https://api.rtradingjournal.com',
        RTJ_API_TOKEN: badSecret,
      });
    } catch (err) {
      caught = err instanceof Error ? err.message : String(err);
    }
    expect(caught).toContain('invalid format');
    expect(caught).not.toContain(badSecret);

    for (const badTimeout of ['100', '999999', '12.5', 'abc']) {
      expect(() =>
        loadConfig({
          RTJ_API_BASE: 'https://api.rtradingjournal.com',
          RTJ_API_TOKEN: VALID_TOKEN,
          RTJ_REQUEST_TIMEOUT_MS: badTimeout,
        }),
      ).toThrow('RTJ_REQUEST_TIMEOUT_MS');
    }
  });
});
