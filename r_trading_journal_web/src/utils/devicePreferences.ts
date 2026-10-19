import type { ThemePreference } from './theme';

/**
 * Language and theme picked BEFORE an account knows about them.
 *
 * A visitor can pick a language and a theme on the signed-out front page.
 * The pick is saved on this device (see `applyLanguagePreference` and
 * `applyTheme`). Right after they log in, any value their account does not
 * have yet is copied from the device to the account, so a new user keeps
 * what they picked. A value the account already has always wins.
 *
 * This happens ONLY at the moment of login, never on a normal page load.
 * The device copy is also a mirror of the account's value, so on a normal
 * load "the device has a value" does not mean "someone just picked it". If
 * we copied on every load, a user who chose "System" (null) on one device
 * would have that choice undone by another device's old mirror.
 */

// One-shot flag: set by a real login, read once when the account's settings
// first arrive. It lives in memory, so a reload in between forgets it (the
// copy is then skipped, which only costs the user one more click).
let freshLogin = false;

/** Call when a user has just logged in (not on a token refresh). */
export function markFreshLogin(): void {
  freshLogin = true;
}

/** Returns `true` once after `markFreshLogin`, then `false` until the next login. */
export function consumeFreshLogin(): boolean {
  const value = freshLogin;
  freshLogin = false;
  return value;
}

export interface PreferencePair {
  preferredLanguage: string | null;
  theme: ThemePreference | null;
}

export type PreferencePatch = Partial<{
  preferredLanguage: string;
  theme: ThemePreference;
}>;

/**
 * The device values to save to the account: each field the account has not
 * set (`null`) and the device has. Empty object = nothing to save.
 */
export function preferencesToAdopt(
  account: PreferencePair,
  device: PreferencePair,
): PreferencePatch {
  const patch: PreferencePatch = {};
  if (account.preferredLanguage === null && device.preferredLanguage !== null) {
    patch.preferredLanguage = device.preferredLanguage;
  }
  if (account.theme === null && device.theme !== null) {
    patch.theme = device.theme;
  }
  return patch;
}
