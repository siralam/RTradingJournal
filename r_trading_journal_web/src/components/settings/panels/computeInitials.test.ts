import { describe, it, expect } from 'vitest';
import { computeInitials } from './computeInitials';

describe('computeInitials', () => {
  it('returns "?" for empty input', () => {
    expect(computeInitials('')).toBe('?');
  });

  it('returns "?" for whitespace-only input', () => {
    expect(computeInitials('   \t\n  ')).toBe('?');
  });

  it('upper-cases first two chars of a single word', () => {
    expect(computeInitials('alice')).toBe('AL');
  });

  it('takes first char of first two words for multi-word names', () => {
    expect(computeInitials('Alice Bob')).toBe('AB');
  });

  it('ignores third and later words', () => {
    expect(computeInitials('Alice Bob Carol')).toBe('AB');
  });

  it('handles multiple spaces between words', () => {
    expect(computeInitials('Alice   Bob')).toBe('AB');
  });

  it('trims surrounding whitespace', () => {
    expect(computeInitials('  alice  ')).toBe('AL');
  });

  it('preserves emoji and other surrogate pairs as a single grapheme', () => {
    // '🎉' is a surrogate pair; naive slice(0,2) would corrupt it.
    expect(computeInitials('🎉party')).toBe('🎉P');
  });

  it('treats a single short word correctly', () => {
    expect(computeInitials('a')).toBe('A');
  });

  it('uppercases non-Latin where the locale permits', () => {
    expect(computeInitials('über')).toBe('ÜB');
  });
});
