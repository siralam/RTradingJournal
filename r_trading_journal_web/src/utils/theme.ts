import { useSyncExternalStore } from 'react';

/**
 * Colour theme.
 *
 * The user's choice is saved on the account (`UserSettings.theme`). It can
 * be `'light'`, `'dark'`, or `null` (the user has not chosen). For now,
 * `null` shows light mode. It is kept apart from an explicit `'light'` so
 * that `null` can later mean "follow the device setting".
 *
 * The theme is applied as `data-theme` on <html>; the colour tokens in
 * `globals.css` react to it. A copy is kept in localStorage so that
 * `public/theme-init.js` can set the theme before the page is first drawn
 * (no white flash for dark-mode users). The same copy holds a pick made on
 * the signed-out front page, and it is kept after sign-out.
 *
 * Once the account's settings arrive, a saved account value always wins.
 * The one exception is right after a login, when the account has no value
 * yet: then the device's pick is kept and saved to the account (see
 * `src/utils/devicePreferences.ts`).
 *
 * `resolveTheme` and `public/theme-init.js` must agree on the rule — the
 * test in `theme.test.ts` runs the script and checks that they do.
 */

export type ThemePreference = 'light' | 'dark';
export type AppliedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'rtj.theme';

/** Turn the saved choice into the theme to show. `null` → light (for now). */
export function resolveTheme(
  preference: ThemePreference | null | undefined,
): AppliedTheme {
  return preference === 'dark' ? 'dark' : 'light';
}

/** Show `preference` now, and remember it on this device for the next load. */
export function applyTheme(preference: ThemePreference | null): void {
  document.documentElement.dataset.theme = resolveTheme(preference);
  try {
    if (preference) {
      localStorage.setItem(THEME_STORAGE_KEY, preference);
    } else {
      localStorage.removeItem(THEME_STORAGE_KEY);
    }
  } catch {
    // Storage can be blocked (private mode). The theme still applies for
    // this page; only the no-flash copy for the next load is lost.
  }
}

/**
 * The theme saved on this device, or `null` when there is none. Like the
 * language copy, it is either a pick made while signed out or a copy of the
 * account's saved theme.
 */
export function readStoredTheme(): ThemePreference | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

/** The theme currently on <html>. */
export function readAppliedTheme(): AppliedTheme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  return () => observer.disconnect();
}

/**
 * The theme currently shown, re-rendering when it changes. For code that
 * cannot read CSS variables — e.g. Recharts strokes, which are SVG
 * attributes.
 */
export function useAppliedTheme(): AppliedTheme {
  return useSyncExternalStore(subscribe, readAppliedTheme, () => 'light');
}
