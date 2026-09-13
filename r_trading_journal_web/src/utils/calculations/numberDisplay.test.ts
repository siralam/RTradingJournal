import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import {
  formatNumberClean,
  formatPriceCompact,
  formatReturnR,
} from './numberDisplay';

describe('formatNumberClean', () => {
  it('returns "--" for null/undefined/empty string', () => {
    expect(formatNumberClean(null)).toBe('--');
    expect(formatNumberClean(undefined)).toBe('--');
    expect(formatNumberClean('')).toBe('--');
  });

  it('returns "0" for zero (regardless of trailing zeros)', () => {
    expect(formatNumberClean(0)).toBe('0');
    expect(formatNumberClean('0.00')).toBe('0');
    expect(formatNumberClean(new Decimal('0.0000'))).toBe('0');
  });

  it('trims trailing zeros up to maxDecimals (default 8)', () => {
    expect(formatNumberClean('1.5000')).toBe('1.5');
    expect(formatNumberClean('123.456')).toBe('123.456');
  });

  it('does NOT group thousands', () => {
    expect(formatNumberClean('1234567.89')).toBe('1234567.89');
  });

  it('honours custom maxDecimals', () => {
    expect(formatNumberClean('1.123456789', 4)).toBe('1.1235');
  });

  it('accepts Decimal, string, number', () => {
    expect(formatNumberClean(new Decimal('1.5'))).toBe('1.5');
    expect(formatNumberClean(1.5)).toBe('1.5');
    expect(formatNumberClean('1.5')).toBe('1.5');
  });
});

describe('formatPriceCompact', () => {
  it('returns "--" for null/undefined/empty string', () => {
    expect(formatPriceCompact(null)).toBe('--');
    expect(formatPriceCompact(undefined)).toBe('--');
    expect(formatPriceCompact('')).toBe('--');
  });

  it('returns "0" for zero', () => {
    expect(formatPriceCompact(0)).toBe('0');
    expect(formatPriceCompact('0.0000')).toBe('0');
  });

  it('rounds to 6 significant digits and strips trailing zeros from rounding', () => {
    expect(formatPriceCompact('0.0001234001234')).toBe('0.0001234');
  });

  it('keeps original precision when fewer than 6 significant digits', () => {
    expect(formatPriceCompact('0.001234')).toBe('0.001234');
  });

  it('groups thousands and rounds to 6 sig figs for typical prices', () => {
    expect(formatPriceCompact('101123.45')).toBe('101,123');
    expect(formatPriceCompact('98765.4321')).toBe('98,765.4');
  });

  it('preserves full integer precision for values >= 1,000,000', () => {
    expect(formatPriceCompact('1234567')).toBe('1,234,567');
  });

  it('drops the decimals for values >= 1,000,000 (half-up), sign kept', () => {
    expect(formatPriceCompact('1000100.123456789123')).toBe('1,000,100');
    expect(formatPriceCompact('-2345678.5')).toBe('-2,345,679');
  });

  it('handles negative values', () => {
    expect(formatPriceCompact('-101123.45')).toBe('-101,123');
  });

  it('accepts Decimal, string, number', () => {
    expect(formatPriceCompact(new Decimal('98765.4321'))).toBe('98,765.4');
    expect(formatPriceCompact(98765.4321)).toBe('98,765.4');
  });
});

describe('formatReturnR', () => {
  it('formats a positive multiple with a + sign and 1 dp', () => {
    expect(formatReturnR(new Decimal('2.34'))).toBe('+2.3R');
  });

  it('formats a negative multiple with a U+2212 minus', () => {
    expect(formatReturnR(new Decimal('-1.5'))).toBe('−1.5R');
  });

  it('formats zero without a sign', () => {
    expect(formatReturnR(new Decimal('0'))).toBe('0.0R');
  });

  it('returns "--" for null/undefined', () => {
    expect(formatReturnR(null)).toBe('--');
    expect(formatReturnR(undefined)).toBe('--');
  });
});
