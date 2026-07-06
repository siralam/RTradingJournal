import { parseTrustProxy } from './trust-proxy';

describe('parseTrustProxy', () => {
  it('defaults to false when unset or blank (never trust a forgeable header)', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('   ')).toBe(false);
  });

  it('parses explicit booleans case-insensitively', () => {
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('TRUE')).toBe(true);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('False')).toBe(false);
  });

  it('parses a bare integer as a hop count', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    // 0 hops = trust nothing — equivalent to off, but a valid explicit form.
    expect(parseTrustProxy('0')).toBe(0);
  });

  it('parses anything else as a comma-separated address/CIDR list', () => {
    expect(parseTrustProxy('10.0.0.1')).toEqual(['10.0.0.1']);
    expect(parseTrustProxy('10.0.0.0/8, 172.16.0.1')).toEqual([
      '10.0.0.0/8',
      '172.16.0.1',
    ]);
    // Stray separators don't produce empty entries.
    expect(parseTrustProxy('10.0.0.1,,')).toEqual(['10.0.0.1']);
  });
});
