import { resolveDisplayName } from './user-settings.service';

describe('resolveDisplayName', () => {
  it('returns the stored value when set', () => {
    expect(resolveDisplayName('Alice', 'alice@example.com')).toBe('Alice');
  });

  it('trims surrounding whitespace from the stored value', () => {
    expect(resolveDisplayName('  Alice  ', 'alice@example.com')).toBe('Alice');
  });

  it('falls back to the email local-part when stored is null', () => {
    expect(resolveDisplayName(null, 'alice@example.com')).toBe('alice');
  });

  it('falls back when stored is an empty string', () => {
    expect(resolveDisplayName('', 'alice@example.com')).toBe('alice');
  });

  it('falls back when stored is whitespace-only', () => {
    expect(resolveDisplayName('   ', 'alice@example.com')).toBe('alice');
  });

  it('returns "user" when the email has no "@"', () => {
    expect(resolveDisplayName(null, 'malformed')).toBe('user');
  });

  it('returns "user" when "@" is at the very start of the email', () => {
    expect(resolveDisplayName(null, '@example.com')).toBe('user');
  });
});
