import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';
import {
  benchmarkReturnFraction,
  positionReturnFraction,
} from './positionBenchmark';

// Minimal OpenPosition factory — only the fields these helpers read matter.
function pos(overrides: Partial<OpenPosition>): OpenPosition {
  return {
    benchmark: 'SPY',
    benchmarkPriceAtEntry: new Decimal('100'),
    benchmarkPriceAtWindowEnd: new Decimal('110'),
    avgEntry: new Decimal('50'),
    currentPrice: new Decimal('60'),
    quantity: new Decimal('10'),
    journaledIncome: new Decimal('0'),
    // Un-scaled buy-and-hold default: lifetime basis == current-lot basis (500).
    lifetimeCostBasis: new Decimal('500'),
    ...overrides,
  } as OpenPosition;
}

describe('benchmarkReturnFraction', () => {
  it('computes (end − entry) / entry as a fraction', () => {
    expect(benchmarkReturnFraction(pos({}))?.toFixed()).toBe('0.1');
  });

  it('is null when no benchmark is set', () => {
    expect(benchmarkReturnFraction(pos({ benchmark: null }))).toBeNull();
  });

  it('is null when either benchmark price is missing', () => {
    expect(
      benchmarkReturnFraction(pos({ benchmarkPriceAtEntry: null })),
    ).toBeNull();
    expect(
      benchmarkReturnFraction(pos({ benchmarkPriceAtWindowEnd: null })),
    ).toBeNull();
  });

  it('is null (no divide-by-zero) when the entry price is zero', () => {
    expect(
      benchmarkReturnFraction(pos({ benchmarkPriceAtEntry: new Decimal('0') })),
    ).toBeNull();
  });
});

describe('positionReturnFraction', () => {
  it('computes the price return (current − avgEntry) / avgEntry for a long with no income', () => {
    expect(positionReturnFraction(pos({}))?.toFixed()).toBe('0.2');
  });

  it('adds the journaled-income yield (total return) for a long', () => {
    // price return 0.2 + income 25 / lifetimeCostBasis 500 = 0.05 → 0.25.
    expect(
      positionReturnFraction(
        pos({ journaledIncome: new Decimal('25') }),
      )?.toFixed(),
    ).toBe('0.25');
  });

  it('uses the lifetime cost basis (not the current lot) for the income yield after a sell-down', () => {
    // Sold down: current lot is avgEntry 50 × qty 10 = 500, but lifetime invested
    // was 5000 (opened 100 @ 50). Income 100 must yield 100/5000 = 0.02, NOT the
    // current-lot 100/500 = 0.2. price 0.2 + 0.02 = 0.22 (current-lot would be 0.4).
    expect(
      positionReturnFraction(
        pos({
          journaledIncome: new Decimal('100'),
          lifetimeCostBasis: new Decimal('5000'),
        }),
      )?.toFixed(),
    ).toBe('0.22');
  });

  it('omits the income term (no fabricated denominator) when lifetimeCostBasis is null', () => {
    // Pre-backfill aggregates → null basis → price-only return, never income/0.
    expect(
      positionReturnFraction(
        pos({ journaledIncome: new Decimal('25'), lifetimeCostBasis: null }),
      )?.toFixed(),
    ).toBe('0.2');
  });

  it('omits the income term (no divide-by-zero) when lifetimeCostBasis is a genuine 0', () => {
    expect(
      positionReturnFraction(
        pos({
          journaledIncome: new Decimal('25'),
          lifetimeCostBasis: new Decimal('0'),
        }),
      )?.toFixed(),
    ).toBe('0.2');
  });

  it('subtracts a negative income (short owing a dividend) from the return', () => {
    // Short: avgEntry 50, price fell to 40 → +0.2 price return; owes a dividend
    // (income −25) → −25 / 500 = −0.05 → 0.15.
    expect(
      positionReturnFraction(
        pos({
          quantity: new Decimal('-10'),
          currentPrice: new Decimal('40'),
          journaledIncome: new Decimal('-25'),
        }),
      )?.toFixed(),
    ).toBe('0.15');
  });

  it('negates the ratio for a short (price fall = positive return)', () => {
    // Short: avgEntry 50, price fell to 40 → +20% return on the short.
    expect(
      positionReturnFraction(
        pos({ quantity: new Decimal('-10'), currentPrice: new Decimal('40') }),
      )?.toFixed(),
    ).toBe('0.2');
    // Short losing: price rose to 60 → −20%.
    expect(
      positionReturnFraction(
        pos({ quantity: new Decimal('-10'), currentPrice: new Decimal('60') }),
      )?.toFixed(),
    ).toBe('-0.2');
  });

  it('is null when the live price is unavailable', () => {
    expect(positionReturnFraction(pos({ currentPrice: null }))).toBeNull();
  });

  it('is null (no divide-by-zero) when there is no cost basis', () => {
    expect(
      positionReturnFraction(pos({ avgEntry: new Decimal('0') })),
    ).toBeNull();
  });
});
