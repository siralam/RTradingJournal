import { describe, expect, it } from 'vitest';
import { resolveTagColors, TAG_DARK_INK } from './tag-hue';

describe('resolveTagColors — exact RGB preservation', () => {
  describe('hex parsing', () => {
    it('parses 6-char hex with #', () => {
      expect(resolveTagColors('#ff0000').fill).toBe('rgb(255, 0, 0)');
      expect(resolveTagColors('#00ff00').fill).toBe('rgb(0, 255, 0)');
      expect(resolveTagColors('#0000ff').fill).toBe('rgb(0, 0, 255)');
    });

    it('parses 6-char hex without #', () => {
      expect(resolveTagColors('ff0000').fill).toBe('rgb(255, 0, 0)');
    });

    it('parses 3-char hex shorthand', () => {
      expect(resolveTagColors('#f00').fill).toBe('rgb(255, 0, 0)');
      expect(resolveTagColors('#0f0').fill).toBe('rgb(0, 255, 0)');
    });

    it('is case-insensitive', () => {
      expect(resolveTagColors('#FF0000').fill).toBe('rgb(255, 0, 0)');
    });
  });

  describe('rgb()/rgba() parsing', () => {
    it('parses rgb()', () => {
      expect(resolveTagColors('rgb(255, 0, 0)').fill).toBe('rgb(255, 0, 0)');
    });
    it('parses rgba()', () => {
      expect(resolveTagColors('rgba(0, 0, 255, 0.5)').fill).toBe(
        'rgb(0, 0, 255)',
      );
    });
  });

  describe('contrast text color', () => {
    it('returns white for dark backgrounds', () => {
      expect(resolveTagColors('#000000').contrastFg).toBe('#ffffff');
      expect(resolveTagColors('#2563eb').contrastFg).toBe('#ffffff');
    });

    it('returns a fixed dark ink for light backgrounds (never the theme-dependent page foreground)', () => {
      expect(resolveTagColors('#ffffff').contrastFg).toBe(TAG_DARK_INK);
      expect(resolveTagColors('#f5deb3').contrastFg).toBe(TAG_DARK_INK);
    });
  });

  describe('fallback when color is missing or malformed', () => {
    it('produces a stable hashed-hue OKLCH fill per label', () => {
      const a = resolveTagColors(null, 'Tech').fill;
      const b = resolveTagColors(null, 'Tech').fill;
      expect(a).toBe(b);
      expect(a.startsWith('oklch(')).toBe(true);
    });

    it('falls through to label hash when color is malformed', () => {
      expect(resolveTagColors('not-a-color', 'Tech').fill).toBe(
        resolveTagColors(null, 'Tech').fill,
      );
    });

    it('returns a default OKLCH when neither color nor label given', () => {
      expect(resolveTagColors(null).fill).toMatch(/^oklch\(/);
      expect(resolveTagColors(undefined).fill).toMatch(/^oklch\(/);
    });
  });
});
