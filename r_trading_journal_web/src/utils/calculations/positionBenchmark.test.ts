import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import type { OpenPosition } from '../../types';
import {
  benchmarkDiffFraction,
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
    // 10 @ 50 held at 60 → +100 on a never-scaled basis of 500.
    totalPnl: new Decimal('100'),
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
  it('is totalPnl ÷ lifetimeCostBasis for a never-scaled long', () => {
    // 10 @ 50 → basis 500; price 60 → totalPnl +100 → 0.2.
    expect(positionReturnFraction(pos({}))?.toFixed()).toBe('0.2');
  });

  it('counts the realised loss of an earlier partial sell (real NOW case)', () => {
    // BUY 450 @ 129.127, SELL 250 @ 122.112. 200 left, price 132.53 is ABOVE the
    // current-lot cost, but totalPnl is −1076.40 → −1076.40 / 58107.15 < 0.
    const r = positionReturnFraction(
      pos({
        totalPnl: new Decimal('-1076.4'),
        lifetimeCostBasis: new Decimal('129.127').times(450),
      }),
    );
    expect(r?.toDecimalPlaces(4).toFixed()).toBe('-0.0185');
  });

  it('never goes infinite after a winning partial sell (diluted cost 0)', () => {
    // Buy 100 @ 100, price doubles, sell 50 → totalPnl +10000 on 10000 put in.
    expect(
      positionReturnFraction(
        pos({
          totalPnl: new Decimal('10000'),
          lifetimeCostBasis: new Decimal('10000'),
        }),
      )?.toFixed(),
    ).toBe('1');
  });

  it('pulls the return toward 0 after a sell and buy-back (accepted residual)', () => {
    // Buy 100 @ 100, sell 100 @ 110, buy 100 @ 110, price 121 → totalPnl +2100.
    // Basis counts both buys (21000) → 0.1, not the ~0.19–0.21 a time-weighted view gives.
    expect(
      positionReturnFraction(
        pos({
          totalPnl: new Decimal('2100'),
          lifetimeCostBasis: new Decimal('21000'),
        }),
      )?.toFixed(),
    ).toBe('0.1');
  });

  it('is positive for a winning short and negative for a losing one (totalPnl is signed)', () => {
    expect(
      positionReturnFraction(
        pos({ quantity: new Decimal('-10'), totalPnl: new Decimal('100') }),
      )?.toFixed(),
    ).toBe('0.2');
    expect(
      positionReturnFraction(
        pos({ quantity: new Decimal('-10'), totalPnl: new Decimal('-100') }),
      )?.toFixed(),
    ).toBe('-0.2');
  });

  it('is a genuine 0 when totalPnl is exactly 0', () => {
    expect(
      positionReturnFraction(pos({ totalPnl: new Decimal('0') }))?.toFixed(),
    ).toBe('0');
  });

  it('is null when the live price is unavailable (totalPnl null)', () => {
    expect(positionReturnFraction(pos({ totalPnl: null }))).toBeNull();
  });

  it('is null (no fabricated denominator) when lifetimeCostBasis is null', () => {
    expect(positionReturnFraction(pos({ lifetimeCostBasis: null }))).toBeNull();
  });

  it('is null when lifetimeCostBasis is negative (not a real basis)', () => {
    expect(
      positionReturnFraction(pos({ lifetimeCostBasis: new Decimal('-500') })),
    ).toBeNull();
  });

  it('is null (no divide-by-zero) when lifetimeCostBasis is 0', () => {
    expect(
      positionReturnFraction(pos({ lifetimeCostBasis: new Decimal('0') })),
    ).toBeNull();
  });
});

describe('benchmarkDiffFraction', () => {
  it('is the lifetime position return minus the benchmark return', () => {
    // Position 0.2, benchmark (110 − 100) / 100 = 0.1 → Δ 0.1.
    expect(benchmarkDiffFraction(pos({}))?.toFixed()).toBe('0.1');
  });

  it('is null when either side is missing', () => {
    expect(benchmarkDiffFraction(pos({ totalPnl: null }))).toBeNull();
    expect(benchmarkDiffFraction(pos({ benchmark: null }))).toBeNull();
  });
});
