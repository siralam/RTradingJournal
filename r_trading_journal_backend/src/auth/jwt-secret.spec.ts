import { resolveJwtSecret } from './jwt-secret';

describe('resolveJwtSecret', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    // Assigning undefined to a process.env key stringifies it to
    // "undefined" — delete instead when it was originally unset.
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  describe('in production', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
    });

    it('returns a real configured secret unchanged', () => {
      expect(resolveJwtSecret('a-strong-random-value')).toBe(
        'a-strong-random-value',
      );
    });

    it('throws when unset', () => {
      expect(() => resolveJwtSecret(undefined)).toThrow(/JWT_SECRET/);
    });

    it('throws when empty (compose `${VAR:?}` only catches unset)', () => {
      expect(() => resolveJwtSecret('')).toThrow(/JWT_SECRET/);
    });

    it('throws on the dev placeholder', () => {
      expect(() =>
        resolveJwtSecret('dev-only-jwt-secret-change-in-production'),
      ).toThrow(/JWT_SECRET/);
    });

    it('throws on the pre-hardening fallback constant', () => {
      expect(() => resolveJwtSecret('default-secret')).toThrow(/JWT_SECRET/);
    });
  });

  describe('outside production', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'development';
    });

    it('returns a configured secret unchanged', () => {
      expect(resolveJwtSecret('local-secret')).toBe('local-secret');
    });

    it('falls back to the dev placeholder when unset or empty', () => {
      expect(resolveJwtSecret(undefined)).toBe(
        'dev-only-jwt-secret-change-in-production',
      );
      expect(resolveJwtSecret('')).toBe(
        'dev-only-jwt-secret-change-in-production',
      );
    });
  });
});
