import { isValidIanaTimezone, normalizeIanaTimezone } from './timezone';

describe('normalizeIanaTimezone', () => {
  it('returns canonical name for valid IANA timezones', () => {
    expect(normalizeIanaTimezone('UTC')).toBe('UTC');
    expect(normalizeIanaTimezone('Asia/Hong_Kong')).toBe('Asia/Hong_Kong');
    expect(normalizeIanaTimezone('America/New_York')).toBe('America/New_York');
    expect(normalizeIanaTimezone('Europe/London')).toBe('Europe/London');
  });

  it('canonicalises case variants and aliases', () => {
    // DateTimeFormat is case-insensitive for input, returns canonical case
    expect(normalizeIanaTimezone('utc')).toBe('UTC');
    expect(normalizeIanaTimezone('asia/hong_kong')).toBe('Asia/Hong_Kong');
    // Etc/UTC and GMT collapse to UTC
    expect(normalizeIanaTimezone('Etc/UTC')).toBe('UTC');
    expect(normalizeIanaTimezone('GMT')).toBe('UTC');
    // Legacy aliases canonicalise to current zones
    expect(normalizeIanaTimezone('US/Eastern')).toBe('America/New_York');
    expect(normalizeIanaTimezone('Japan')).toBe('Asia/Tokyo');
  });

  it('trims whitespace before resolving', () => {
    expect(normalizeIanaTimezone('  UTC  ')).toBe('UTC');
    expect(normalizeIanaTimezone('\tAsia/Hong_Kong\n')).toBe('Asia/Hong_Kong');
  });

  it('returns null for invalid input', () => {
    expect(normalizeIanaTimezone('Foo/Bar')).toBeNull();
    // Space instead of underscore — not accepted
    expect(normalizeIanaTimezone('America/New York')).toBeNull();
    expect(normalizeIanaTimezone('')).toBeNull();
    expect(normalizeIanaTimezone('   ')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(normalizeIanaTimezone(null)).toBeNull();
    expect(normalizeIanaTimezone(undefined)).toBeNull();
    expect(normalizeIanaTimezone(123)).toBeNull();
    expect(normalizeIanaTimezone({})).toBeNull();
  });

  it('rejects strings longer than the max length (DoS guard) without invoking Intl', () => {
    // Length check happens before `.trim()` / `Intl.DateTimeFormat`, so this
    // returns null in O(1) instead of walking a multi-MB string. We pad with
    // padding chars that would also fail validation if they did reach Intl —
    // belt-and-braces.
    const huge = 'A'.repeat(10_000);
    expect(normalizeIanaTimezone(huge)).toBeNull();
  });
});

describe('isValidIanaTimezone', () => {
  it('returns true for valid timezones, false otherwise', () => {
    expect(isValidIanaTimezone('UTC')).toBe(true);
    expect(isValidIanaTimezone('Asia/Hong_Kong')).toBe(true);
    expect(isValidIanaTimezone('Foo/Bar')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);
    expect(isValidIanaTimezone(null)).toBe(false);
  });
});
