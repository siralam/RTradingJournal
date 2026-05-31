import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';
import {
  benchmarkReturnFraction,
  positionReturnFraction,
  positionAlphaFraction,
} from './positionBenchmark';

// Minimal OpenPosition factory — only the fields these helpers read matter.
function pos(overrides: Partial<OpenPosition>): OpenPosition {
  return {
    benchmark: 'SPY',
    benchmarkPriceAtEntry: new Decimal('100'),
    benchmarkPriceAtWindowEnd: new Decimal('110'),
    avgEntry: new Decimal('50'),
    currentPrice: new Decimal('60'),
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
  it('computes (current − avgEntry) / avgEntry', () => {
    expect(positionReturnFraction(pos({}))?.toFixed()).toBe('0.2');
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

describe('positionAlphaFraction', () => {
  it('is positionReturn − benchmarkReturn', () => {
    // 0.2 − 0.1 = 0.1
    expect(positionAlphaFraction(pos({}))?.toFixed()).toBe('0.1');
  });

  it('can be negative when the position trails its benchmark', () => {
    // posReturn 0.2, benchReturn (200-100)/100 = 1.0 → alpha = -0.8
    expect(
      positionAlphaFraction(
        pos({ benchmarkPriceAtWindowEnd: new Decimal('200') }),
      )?.toFixed(),
    ).toBe('-0.8');
  });

  it('is null when the benchmark leg is unavailable', () => {
    expect(positionAlphaFraction(pos({ benchmark: null }))).toBeNull();
  });

  it('is null when the position leg is unavailable', () => {
    expect(positionAlphaFraction(pos({ currentPrice: null }))).toBeNull();
  });
});
