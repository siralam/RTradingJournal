/**
 * Colour themes the web app can render. `null` (not in this list) means the
 * user has not chosen one; the web app shows light for `null` today.
 */
export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/**
 * Colours the web app uses for "up" and "down" (prices, P&L, returns,
 * BUY/SELL). 'up-green' = green up, red down. 'up-red' = red up, green down.
 * `null` (not in this list) means the user has not chosen; the web app then
 * picks from the browser language.
 */
export const PRICE_COLORS = ['up-green', 'up-red'] as const;
export type PriceColors = (typeof PRICE_COLORS)[number];

export const DISPLAY_NAME_MAX_LENGTH = 50;

/**
 * Character class (regex body, without the surrounding `[]`) for characters
 * that don't belong in a human-readable display name:
 *   - C0 controls + DEL (U+0000-U+001F, U+007F)
 *   - C1 controls (U+0080-U+009F)
 *   - Zero-width chars + BOM (U+200B-U+200D, U+FEFF)
 *   - Bidi overrides / isolates (U+202A-U+202E, U+2066-U+2069)
 *
 * Kept as a string so we can compose it into both a "contains disallowed"
 * detector (tests) and an "all-allowed" anchored matcher (the DTO).
 */
export const DISPLAY_NAME_DISALLOWED_CLASS =
  '\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200D\\uFEFF\\u202A-\\u202E\\u2066-\\u2069';

/** Matches any string containing at least one disallowed character. */
export const DISPLAY_NAME_DISALLOWED_RE = new RegExp(
  `[${DISPLAY_NAME_DISALLOWED_CLASS}]`,
);

/** Matches strings made up entirely of allowed characters. */
export const DISPLAY_NAME_ALLOWED_RE = new RegExp(
  `^[^${DISPLAY_NAME_DISALLOWED_CLASS}]+$`,
);
