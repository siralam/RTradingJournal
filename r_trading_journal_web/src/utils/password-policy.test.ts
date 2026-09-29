import { describe, it, expect } from 'vitest';
import {
  ALLOWED_SPECIAL_CHARS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  confirmMatches,
  isStrongPassword,
  scorePassword,
} from './password-policy';

// These tests double as a parity contract with the backend's
// `src/common/validators/is-strong-password.validator.spec.ts`. Every
// case in the backend spec is mirrored here; any change in either
// direction must update both files.

describe('isStrongPassword (backend-parity)', () => {
  it('accepts a password meeting all rules', () => {
    expect(isStrongPassword('Abcdef1!')).toBe(true);
    expect(isStrongPassword('Sup3r$ecret#2026')).toBe(true);
  });

  it('rejects passwords shorter than 8 chars', () => {
    expect(isStrongPassword('Ab1!')).toBe(false);
  });

  it('rejects passwords longer than 128 chars', () => {
    const tooLong = 'A1!'.repeat(50);
    expect(tooLong.length).toBeGreaterThan(MAX_PASSWORD_LENGTH);
    expect(isStrongPassword(tooLong)).toBe(false);
  });

  it('requires a letter', () => {
    expect(isStrongPassword('12345678!')).toBe(false);
  });

  it('requires a digit', () => {
    expect(isStrongPassword('Abcdefgh!')).toBe(false);
  });

  it('requires a special character', () => {
    expect(isStrongPassword('Abcdefg1')).toBe(false);
  });

  it('rejects whitespace and other disallowed characters', () => {
    expect(isStrongPassword('Abcdef1! ')).toBe(false);
    expect(isStrongPassword('Abcdef1!\n')).toBe(false);
    expect(isStrongPassword('Abcdef1!é')).toBe(false);
  });

  it('rejects non-string input', () => {
    expect(isStrongPassword(undefined)).toBe(false);
    expect(isStrongPassword(null)).toBe(false);
    expect(isStrongPassword(12345678)).toBe(false);
  });
});

describe('isStrongPassword — every allowed special accepted', () => {
  it.each([...ALLOWED_SPECIAL_CHARS].map((c) => [c]))(
    'accepts %s as the special char',
    (ch) => {
      expect(isStrongPassword(`Abcdefg1${ch}`)).toBe(true);
    },
  );
});

describe('isStrongPassword — exact length boundaries', () => {
  it(`accepts exactly ${MIN_PASSWORD_LENGTH} chars`, () => {
    expect(isStrongPassword('Abcdef1!')).toBe(true);
    expect('Abcdef1!'.length).toBe(MIN_PASSWORD_LENGTH);
  });

  it(`rejects exactly ${MIN_PASSWORD_LENGTH - 1} chars`, () => {
    expect(isStrongPassword('Abcdf1!')).toBe(false);
    expect('Abcdf1!'.length).toBe(MIN_PASSWORD_LENGTH - 1);
  });

  it(`accepts exactly ${MAX_PASSWORD_LENGTH} chars`, () => {
    const base = 'Aa1!';
    const filler = 'a'.repeat(MAX_PASSWORD_LENGTH - base.length);
    const pw = base + filler;
    expect(pw.length).toBe(MAX_PASSWORD_LENGTH);
    expect(isStrongPassword(pw)).toBe(true);
  });

  it(`rejects exactly ${MAX_PASSWORD_LENGTH + 1} chars`, () => {
    const base = 'Aa1!';
    const filler = 'a'.repeat(MAX_PASSWORD_LENGTH + 1 - base.length);
    const pw = base + filler;
    expect(pw.length).toBe(MAX_PASSWORD_LENGTH + 1);
    expect(isStrongPassword(pw)).toBe(false);
  });
});

describe('scorePassword', () => {
  it('returns score 0 and empty label for empty string', () => {
    const r = scorePassword('');
    expect(r.score).toBe(0);
    expect(r.label).toBe('');
    expect(r.valid).toBe(false);
    expect(r.checks).toEqual({
      len: false,
      letter: false,
      digit: false,
      special: false,
    });
  });

  it('scores 1 (weak) for a password meeting only one rule', () => {
    const r = scorePassword('a');
    expect(r.score).toBe(1);
    expect(r.label).toBe('weak');
    expect(r.valid).toBe(false);
  });

  it('scores 2 (fair) for two rules met', () => {
    const r = scorePassword('a1');
    expect(r.score).toBe(2);
    expect(r.label).toBe('fair');
  });

  it('scores 3 (good) for three rules met', () => {
    const r = scorePassword('a1!');
    expect(r.score).toBe(3);
    expect(r.label).toBe('good');
    expect(r.checks.len).toBe(false);
  });

  it('scores 4 (strong) and valid for a fully-compliant password', () => {
    const r = scorePassword('Abcdef1!');
    expect(r.score).toBe(4);
    expect(r.label).toBe('strong');
    expect(r.valid).toBe(true);
    expect(r.tooLong).toBe(false);
    expect(r.hasDisallowedChar).toBe(false);
  });

  it('flags tooLong without dropping score (UI surfaces it as a hard error)', () => {
    const pw = 'Aa1!' + 'a'.repeat(MAX_PASSWORD_LENGTH);
    const r = scorePassword(pw);
    expect(r.tooLong).toBe(true);
    expect(r.valid).toBe(false);
  });

  it('flags hasDisallowedChar on non-ASCII / whitespace input', () => {
    expect(scorePassword('Abcdef1!é').hasDisallowedChar).toBe(true);
    expect(scorePassword('Abcdef1! ').hasDisallowedChar).toBe(true);
    expect(scorePassword('Abcdef1!\t').hasDisallowedChar).toBe(true);
  });

  it('handles each escapeable special in the allow set', () => {
    // The regex-class escapes for `\`, `]`, `-`, `^` are the easiest
    // places for parity to drift between frontend and backend. Lock
    // them in.
    expect(scorePassword('Abcdefg1\\').valid).toBe(true);
    expect(scorePassword('Abcdefg1]').valid).toBe(true);
    expect(scorePassword('Abcdefg1-').valid).toBe(true);
    expect(scorePassword('Abcdefg1^').valid).toBe(true);
    expect(scorePassword('Abcdefg1`').valid).toBe(true);
  });

  it('a password with disallowed char does not pass `valid` even with 4 checks met', () => {
    const r = scorePassword('Abcdef1!é');
    expect(r.score).toBe(4);
    expect(r.hasDisallowedChar).toBe(true);
    expect(r.valid).toBe(false);
  });
});

describe('confirmMatches', () => {
  it('is false while the confirm field is empty', () => {
    expect(confirmMatches('Passw0rd!', '')).toBe(false);
    expect(confirmMatches('', '')).toBe(false);
  });
  it('is true only for an exact match', () => {
    expect(confirmMatches('Passw0rd!', 'Passw0rd!')).toBe(true);
    expect(confirmMatches('Passw0rd!', 'passw0rd!')).toBe(false);
    expect(confirmMatches('Passw0rd!', 'Passw0rd! ')).toBe(false);
  });
});
