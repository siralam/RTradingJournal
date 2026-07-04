/**
 * Shared time-comparison rules for the admin panel. Single source for the
 * "expired grant" / "locked account" invariants so the list and detail views
 * can never drift. Both read the clock at render time — an in-view flip only
 * shows on the next re-render (accepted; matches the codebase pattern).
 */

/** A role grant is expired when its expiry instant is in the past. */
export function isExpired(expiresAt: string | null): boolean {
  return expiresAt !== null && new Date(expiresAt).getTime() <= Date.now();
}

/** Locked iff the raw lockout instant is in the future (stale = not locked). */
export function isLockedNow(lockedUntil: string | null): boolean {
  return lockedUntil !== null && new Date(lockedUntil).getTime() > Date.now();
}
