import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import { fromBaseCurrency, toBaseCurrency } from './fxConversion';

// rates[ccy] = base value of 1 unit of ccy (amount * rate = base).
// e.g. base USD: 1 HKD = 0.128 USD; 1 EUR = 1.08 USD.
const rates = { HKD: 0.128, EUR: 1.08 };
const d = (v: string) => new Decimal(v);

describe('toBaseCurrency', () => {
  it('passes through when the currency IS the base', () => {
    expect(toBaseCurrency(d('100'), 'USD', 'USD', rates)!.toString()).toBe(
      '100',
    );
  });

  it('multiplies by the rate to reach base', () => {
    expect(toBaseCurrency(d('1000'), 'HKD', 'USD', rates)!.toString()).toBe(
      '128',
    );
  });

  it('returns null (never a fabricated 0) when the rate is missing', () => {
    expect(toBaseCurrency(d('1000'), 'JPY', 'USD', rates)).toBeNull();
    expect(toBaseCurrency(d('1000'), 'JPY', 'USD', null)).toBeNull();
  });
});

describe('fromBaseCurrency', () => {
  it('passes through when the currency IS the base (works even with null rates)', () => {
    expect(fromBaseCurrency(d('100'), 'USD', 'USD', null)!.toString()).toBe(
      '100',
    );
  });

  it('divides by the rate to leave base', () => {
    // 128 USD ÷ 0.128 = 1000 HKD
    expect(fromBaseCurrency(d('128'), 'HKD', 'USD', rates)!.toString()).toBe(
      '1000',
    );
  });

  it('returns null when the rate is missing', () => {
    expect(fromBaseCurrency(d('100'), 'JPY', 'USD', rates)).toBeNull();
    expect(fromBaseCurrency(d('100'), 'HKD', 'USD', null)).toBeNull();
  });

  it('returns null for a zero rate instead of producing Infinity', () => {
    expect(fromBaseCurrency(d('100'), 'HKD', 'USD', { HKD: 0 })).toBeNull();
  });

  it('round-trips with toBaseCurrency', () => {
    const base = toBaseCurrency(d('1000'), 'EUR', 'USD', rates)!; // 1080
    expect(fromBaseCurrency(base, 'EUR', 'USD', rates)!.toString()).toBe(
      '1000',
    );
  });
});
