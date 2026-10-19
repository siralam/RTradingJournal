import { describe, it, expect } from 'vitest';
import {
  isSameAccount,
  isSessionRefreshDue,
  refreshIntervalMs,
  SESSION_REFRESH_INTERVAL_MS,
} from './sessionRefresh';

const NOW = new Date('2026-09-13T12:00:00.000Z').getTime();
const DAY = SESSION_REFRESH_INTERVAL_MS;

/** An unsigned JWT-shaped string; only the payload matters here. */
function token(claims: Record<string, unknown>): string {
  const b64url = (o: unknown) =>
    btoa(JSON.stringify(o))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url(claims)}.sig`;
}

describe('isSessionRefreshDue', () => {
  it('refreshes at once when this tab has not refreshed yet', () => {
    expect(isSessionRefreshDue(null, NOW, DAY)).toBe(true);
  });

  it('does not refresh before the interval has passed', () => {
    expect(isSessionRefreshDue(NOW, NOW, DAY)).toBe(false);
    expect(isSessionRefreshDue(NOW - DAY + 1, NOW, DAY)).toBe(false);
  });

  it('refreshes once the interval has passed', () => {
    expect(isSessionRefreshDue(NOW - DAY, NOW, DAY)).toBe(true);
    expect(isSessionRefreshDue(NOW - 5 * DAY, NOW, DAY)).toBe(true);
  });

  it('refreshes when the browser clock moved backwards', () => {
    expect(isSessionRefreshDue(NOW + 60_000, NOW, DAY)).toBe(true);
  });
});

describe('refreshIntervalMs', () => {
  it('caps at one day for a long-lived token', () => {
    expect(refreshIntervalMs(token({ iat: 0, exp: 30 * 86400 }))).toBe(DAY);
  });

  it('uses half the token life when that is shorter than a day', () => {
    expect(refreshIntervalMs(token({ iat: 1000, exp: 1000 + 12 * 3600 }))).toBe(
      6 * 3600 * 1000,
    );
  });

  it('falls back to one day when the token life cannot be read', () => {
    expect(refreshIntervalMs('not-a-jwt')).toBe(DAY);
    expect(refreshIntervalMs('a.!!!.c')).toBe(DAY);
    expect(refreshIntervalMs(token({ iat: 100 }))).toBe(DAY);
    expect(refreshIntervalMs(token({ iat: 100, exp: 50 }))).toBe(DAY);
  });
});

describe('isSameAccount', () => {
  it('matches two tokens with the same subject', () => {
    expect(
      isSameAccount(token({ sub: 'u1', iat: 1 }), token({ sub: 'u1', iat: 2 })),
    ).toBe(true);
  });

  it('treats different, missing or unreadable subjects as different accounts', () => {
    expect(isSameAccount(token({ sub: 'u1' }), token({ sub: 'u2' }))).toBe(
      false,
    );
    expect(isSameAccount(token({ sub: 'u1' }), null)).toBe(false);
    expect(isSameAccount(token({}), token({}))).toBe(false);
    expect(isSameAccount('garbage', 'garbage')).toBe(false);
  });
});
