import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import { formatNumberClean } from './numberDisplay';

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
