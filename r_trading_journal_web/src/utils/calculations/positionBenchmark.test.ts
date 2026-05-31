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
  it('computes (current − avgEntry) / avgEntry for a long', () => {
    expect(positionReturnFraction(pos({}))?.toFixed()).toBe('0.2');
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
