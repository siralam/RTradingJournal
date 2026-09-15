import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import { showsDilutedCost } from './positionCostDisplay';

describe('showsDilutedCost', () => {
  const p = (quantity: string, avgEntry: string, realisedPnl: string) => ({
    quantity: new Decimal(quantity),
    avgEntry: new Decimal(avgEntry),
    realisedPnl: new Decimal(realisedPnl),
  });

  it('is false when nothing has been realised (both costs equal)', () => {
    expect(showsDilutedCost(p('100', '50', '0'))).toBe(false);
  });

  it('is false when a tiny realised amount rounds to the same printed price', () => {
    // 50 − 0.0000001 / 100 prints as "50" at 6 significant digits.
    expect(showsDilutedCost(p('100', '50', '0.0000001'))).toBe(false);
  });

  it('is true when the printed prices differ (real NOW case)', () => {
    expect(showsDilutedCost(p('200', '129.131', '-1756.2'))).toBe(true);
  });

  it('is true for a short with a realised gain', () => {
    expect(showsDilutedCost(p('-100', '100', '500'))).toBe(true);
  });

  it('rounds to whole units at 1,000,000 and above, like the formatter', () => {
    // avg 1,000,000; diluted 1,000,000.4 → both print "1,000,000".
    expect(showsDilutedCost(p('10', '1000000', '-4'))).toBe(false);
  });

  it('is false when the position holds nothing (no cost to compare)', () => {
    expect(showsDilutedCost(p('0', '0', '-1756.27'))).toBe(false);
  });
});
