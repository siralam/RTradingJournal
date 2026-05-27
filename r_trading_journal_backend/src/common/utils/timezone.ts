/**
 * IANA timezone helpers.
 *
 * We rely on Node's `Intl.DateTimeFormat` constructor as the source of
 * truth: it throws `RangeError` on unknown IANA names and silently
 * canonicalises aliases (e.g. `utc` → `UTC`, `US/Eastern` →
 * `America/New_York`, `Japan` → `Asia/Tokyo`).
 *
 * `Intl.supportedValuesOf('timeZone')` was considered but omits `UTC` /
 * `Etc/UTC` on some Node builds, so it's the wrong primitive for "is this
 * a valid timezone".
 */

// The longest real IANA name today is "America/Argentina/ComodRivadavia"
// at 32 chars. 100 is a comfortable ceiling that defangs adversarial
// inputs (`.trim()` would otherwise walk multi-MB strings before
// `Intl.DateTimeFormat` rejects them).
const MAX_IANA_NAME_LENGTH = 100;

/**
 * Returns the canonical IANA name if `value` is a valid timezone, or
 * `null` otherwise. Trims whitespace; rejects empty strings and strings
 * longer than `MAX_IANA_NAME_LENGTH` chars.
 *
 * Examples:
 *   normalizeIanaTimezone('utc')           // 'UTC'
 *   normalizeIanaTimezone(' Asia/Hong_Kong ') // 'Asia/Hong_Kong'
 *   normalizeIanaTimezone('US/Eastern')    // 'America/New_York'
 *   normalizeIanaTimezone('Foo/Bar')       // null
 *   normalizeIanaTimezone('')              // null
 */
export function normalizeIanaTimezone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > MAX_IANA_NAME_LENGTH) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return fmt.resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * Boolean predicate built on top of `normalizeIanaTimezone`.
 */
export function isValidIanaTimezone(value: unknown): boolean {
  return normalizeIanaTimezone(value) !== null;
}
