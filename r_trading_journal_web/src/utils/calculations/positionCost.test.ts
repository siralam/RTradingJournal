import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import { averageCostPrice, dilutedCostPrice } from './positionCost';

function cost(quantity: string, avgEntry: string, realisedPnl: string) {
  return dilutedCostPrice({
    quantity: new Decimal(quantity),
    avgEntry: new Decimal(avgEntry),
    realisedPnl: new Decimal(realisedPnl),
  });
}

describe('dilutedCostPrice', () => {
  it('equals avgEntry when nothing has been realised', () => {
    expect(cost('100', '50', '0')?.toFixed()).toBe('50');
  });

  it('raises the cost after a realised loss (real NOW case)', () => {
    // BUY 450 @ 129.127 fee 1.65 → avgEntry 129.13066…; SELL 250 @ 122.112
    // fee 1.6 → realised −1756.2666…; 200 left. Diluted cost ≈ 137.912.
    const avgEntry = new Decimal('58108.8').div(450);
    const realised = new Decimal('122.112')
      .minus(avgEntry)
      .times(250)
      .minus('1.6');
    const result = dilutedCostPrice({
      quantity: new Decimal('200'),
      avgEntry,
      realisedPnl: realised,
    });
    if (result === null) throw new Error('expected a diluted cost');
    expect(result.toDecimalPlaces(3).toFixed()).toBe('137.912');
    // Identity: totalPnl = qty × (price − dilutedCost).
    const price = new Decimal('132.53');
    const totalPnl = price.minus(avgEntry).times(200).plus(realised);
    expect(price.minus(result).times(200).toDecimalPlaces(10).toFixed()).toBe(
      totalPnl.toDecimalPlaces(10).toFixed(),
    );
  });

  it('lowers the cost after a realised gain and dividends', () => {
    // 100 @ 50, realised +1000 (gain + dividends) → (5000 − 1000) / 100 = 40.
    expect(cost('100', '50', '1000')?.toFixed()).toBe('40');
  });

  it('reaches exactly 0 when the realised gain equals the money still in', () => {
    // Buy 100 @ 100, sell 50 @ 200 → realised +5000; 50 left @ 100.
    expect(cost('50', '100', '5000')?.toFixed()).toBe('0');
  });

  it('goes negative (shown as-is) when more than the money still in was taken back', () => {
    expect(cost('40', '100', '6000')?.toFixed()).toBe('-50');
  });

  it('raises a short’s cost after a realised gain', () => {
    // Short −100 @ 100, realised +500 → (−10000 − 500) / −100 = 105.
    expect(cost('-100', '100', '500')?.toFixed()).toBe('105');
  });

  it('lowers a short’s cost after a realised loss', () => {
    expect(cost('-100', '100', '-500')?.toFixed()).toBe('95');
  });

  it('stays finite but large when only a tiny quantity is left', () => {
    expect(cost('0.01', '100', '-10000')?.toFixed()).toBe('1000100');
  });

  it('is null (no fabricated 0) when the position holds nothing', () => {
    expect(cost('0', '0', '-1756.27')).toBeNull();
  });
});

describe('averageCostPrice', () => {
  it('returns avgEntry for a long', () => {
    expect(
      averageCostPrice({
        quantity: new Decimal('200'),
        avgEntry: new Decimal('129.131'),
      })?.toFixed(),
    ).toBe('129.131');
  });

  it('returns a positive price for a short (signed quantity)', () => {
    expect(
      averageCostPrice({
        quantity: new Decimal('-100'),
        avgEntry: new Decimal('99.5'),
      })?.toFixed(),
    ).toBe('99.5');
  });

  it('is null (no fabricated 0) when the position holds nothing', () => {
    expect(
      averageCostPrice({
        quantity: new Decimal('0'),
        avgEntry: new Decimal('0'),
      }),
    ).toBeNull();
  });
});
