import { describe, expect, it } from 'vitest';
import { resolveTagHue } from './tag-hue';

const DEFAULT_HUE = 230;

describe('resolveTagHue', () => {
  describe('hex parsing', () => {
    it('parses 6-char hex with #', () => {
      // Pure red → hue 0
      expect(resolveTagHue('#ff0000')).toBe(0);
      // Pure green → hue 120
      expect(resolveTagHue('#00ff00')).toBe(120);
      // Pure blue → hue 240
      expect(resolveTagHue('#0000ff')).toBe(240);
    });

    it('parses 6-char hex without #', () => {
      expect(resolveTagHue('ff0000')).toBe(0);
      expect(resolveTagHue('00ff00')).toBe(120);
    });

    it('parses 3-char hex shorthand', () => {
      // #f00 expands to #ff0000
      expect(resolveTagHue('#f00')).toBe(0);
      expect(resolveTagHue('#0f0')).toBe(120);
      expect(resolveTagHue('f00')).toBe(0);
    });

    it('is case-insensitive', () => {
      expect(resolveTagHue('#FF0000')).toBe(0);
      expect(resolveTagHue('#Ff0000')).toBe(0);
    });
  });

  describe('rgb()/rgba() parsing', () => {
    it('parses rgb()', () => {
      expect(resolveTagHue('rgb(255, 0, 0)')).toBe(0);
      expect(resolveTagHue('rgb(0,255,0)')).toBe(120);
    });

    it('parses rgba()', () => {
      expect(resolveTagHue('rgba(0, 0, 255, 0.5)')).toBe(240);
    });

    it('parses rgb without spaces', () => {
      expect(resolveTagHue('rgb(255,0,0)')).toBe(0);
    });
  });

  describe('grayscale', () => {
    it('returns 0 for pure greyscale (no chroma — value is arbitrary)', () => {
      // R=G=B → no hue defined; HSL convention returns 0.
      expect(resolveTagHue('#808080')).toBe(0);
      expect(resolveTagHue('#000000')).toBe(0);
      expect(resolveTagHue('#ffffff')).toBe(0);
    });
  });

  describe('fallback by label hash', () => {
    it('returns a stable hash for a label when color is null', () => {
      const a = resolveTagHue(null, 'Tech');
      const b = resolveTagHue(null, 'Tech');
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(360);
    });

    it('returns different hues for different labels (usually)', () => {
      const a = resolveTagHue(null, 'Tech');
      const b = resolveTagHue(null, 'Energy');
      // Not strictly guaranteed but extremely likely for two short strings.
      expect(a).not.toBe(b);
    });

    it('falls through to label hash when color is malformed', () => {
      expect(resolveTagHue('not-a-color', 'Tech')).toBe(
        resolveTagHue(null, 'Tech'),
      );
    });
  });

  describe('default', () => {
    it('returns 230 when neither color nor label is provided', () => {
      expect(resolveTagHue(null)).toBe(DEFAULT_HUE);
      expect(resolveTagHue(undefined)).toBe(DEFAULT_HUE);
      expect(resolveTagHue('')).toBe(DEFAULT_HUE);
    });

    it('returns 230 when color is empty and label is empty', () => {
      expect(resolveTagHue('', '')).toBe(DEFAULT_HUE);
    });

    it('returns 230 when color is unparseable and label is missing', () => {
      expect(resolveTagHue('not-a-color')).toBe(DEFAULT_HUE);
    });
  });

  describe('range', () => {
    it('always returns an integer in [0, 360)', () => {
      const samples = [
        '#abcdef',
        '#123456',
        'rgb(42,99,200)',
        '#a1b2c3',
        '#000001',
      ];
      for (const s of samples) {
        const h = resolveTagHue(s);
        expect(Number.isInteger(h)).toBe(true);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBeLessThan(360);
      }
    });
  });
});
