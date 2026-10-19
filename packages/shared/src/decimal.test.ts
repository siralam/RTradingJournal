import { describe, it, expect } from 'vitest';
import { Decimal, DECIMAL_CONFIG, HUNDRED, ZERO } from './decimal.js';

describe('the ONE Decimal setting', () => {
  it('is precision 50, rounding half up — and it is applied', () => {
    expect(DECIMAL_CONFIG).toEqual({
      precision: 50,
      rounding: Decimal.ROUND_HALF_UP,
    });
    expect(Decimal.precision).toBe(50);
    expect(Decimal.rounding).toBe(Decimal.ROUND_HALF_UP);
    expect(new Decimal(1).div(3).toString()).toBe(`0.${'3'.repeat(50)}`);
  });

  it('rounds a half up, not to even', () => {
    expect(new Decimal('2.5').toDecimalPlaces(0).toString()).toBe('3');
    expect(new Decimal('-2.5').toDecimalPlaces(0).toString()).toBe('-3');
  });

  it('exports the shared constants', () => {
    expect(ZERO.toString()).toBe('0');
    expect(HUNDRED.toString()).toBe('100');
  });
});
