/**
 * Sliding-session timing (ADR-34 amendment).
 *
 * While the app is open we swap the session token for a fresh one well before
 * it expires, so an active user is never signed out, and only a user who stays
 * away for the whole token life (`JWT_EXPIRATION`) must sign in again.
 *
 * WHEN a refresh is due is measured with the browser's own clock only ("when
 * did THIS tab last get a token?"). The token's `iat`/`exp` are server-clock
 * times, and the two clocks can disagree by hours. Their DIFFERENCE (the token
 * life) is safe to use, because both ends come from the same server clock.
 */

/** Refresh at least this often, however long the token lives. */
export const SESSION_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** How often an open tab checks whether the refresh is due (at most). */
export const SESSION_REFRESH_CHECK_MS = 60 * 60 * 1000;

interface TokenClaims {
  sub?: unknown;
  iat?: unknown;
  exp?: unknown;
}

/**
 * Read a JWT's claims WITHOUT checking the signature. Only for timing and for
 * comparing tokens this browser already holds; the server verifies every token
 * it receives. `null` when the token cannot be read.
 */
function readClaims(token: string): TokenClaims | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const claims: unknown = JSON.parse(json);
    return typeof claims === 'object' && claims !== null
      ? (claims as TokenClaims)
      : null;
  } catch {
    return null;
  }
}

/**
 * How long this tab may wait between refreshes: half the token life, capped
 * at one day. Half leaves room for a failed attempt (offline, a deploy) to be
 * retried before the token runs out, even if an operator sets a short
 * `JWT_EXPIRATION`. A token whose life cannot be read uses the one-day cap.
 */
export function refreshIntervalMs(token: string): number {
  const claims = readClaims(token);
  if (
    claims &&
    typeof claims.iat === 'number' &&
    typeof claims.exp === 'number' &&
    claims.exp > claims.iat
  ) {
    return Math.min(
      SESSION_REFRESH_INTERVAL_MS,
      ((claims.exp - claims.iat) * 1000) / 2,
    );
  }
  return SESSION_REFRESH_INTERVAL_MS;
}

/**
 * Whether two tokens belong to the same account. `false` when either token is
 * missing or unreadable, so the caller takes the safe path (treat it as a
 * different account).
 */
export function isSameAccount(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const subA = readClaims(a)?.sub;
  const subB = readClaims(b)?.sub;
  return typeof subA === 'string' && subA === subB;
}

/**
 * Whether the tab should refresh its token now.
 *
 * `lastRefreshedAtMs` is `null` when this tab has not got a token from the
 * server yet (for example, it loaded a token from localStorage). That token
 * may be close to its expiry, so it is refreshed at once.
 */
export function isSessionRefreshDue(
  lastRefreshedAtMs: number | null,
  nowMs: number,
  intervalMs: number,
): boolean {
  if (lastRefreshedAtMs === null) return true;
  const elapsed = nowMs - lastRefreshedAtMs;
  // A negative gap means the browser clock moved backwards. Refresh rather
  // than wait an unknown time for the clock to catch up.
  return elapsed < 0 || elapsed >= intervalMs;
}
