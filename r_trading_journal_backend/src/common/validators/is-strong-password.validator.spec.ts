import { isStrongPassword } from './is-strong-password.validator';

describe('isStrongPassword', () => {
  it('accepts a password meeting all rules', () => {
    expect(isStrongPassword('Abcdef1!')).toBe(true);
    expect(isStrongPassword('Sup3r$ecret#2026')).toBe(true);
  });

  it('rejects passwords shorter than 8 chars', () => {
    expect(isStrongPassword('Ab1!')).toBe(false);
  });

  it('rejects passwords longer than 128 chars', () => {
    const tooLong = 'A1!'.repeat(50);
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
    expect(isStrongPassword('Abcdef1! ')).toBe(false); // space
    expect(isStrongPassword('Abcdef1!\n')).toBe(false); // newline
    expect(isStrongPassword('Abcdef1!é')).toBe(false); // non-ASCII
  });

  it('rejects non-string input', () => {
    expect(isStrongPassword(undefined)).toBe(false);
    expect(isStrongPassword(null)).toBe(false);
    expect(isStrongPassword(12345678)).toBe(false);
  });
});
