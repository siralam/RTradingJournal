import { describe, it, expect } from 'vitest';
import { parseDecimal, parseDecimalOrZero, serializeDecimal, Decimal } from './decimal';

describe('decimal utils (infra smoke test)', () => {
  it('parseDecimal returns null for empty/nullish input', () => {
    expect(parseDecimal(null)).toBeNull();
    expect(parseDecimal(undefined)).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });

  it('parseDecimal parses a numeric string into a Decimal', () => {
    const result = parseDecimal('1.23');
    expect(result).toBeInstanceOf(Decimal);
    expect(result?.toString()).toBe('1.23');
  });

  it('parseDecimalOrZero defaults nullish input to zero', () => {
    expect(parseDecimalOrZero(null).toString()).toBe('0');
  });

  it('serializeDecimal emits a fixed-notation string (no scientific)', () => {
    expect(serializeDecimal(new Decimal('0.0000001'))).toBe('0.0000001');
  });
});
