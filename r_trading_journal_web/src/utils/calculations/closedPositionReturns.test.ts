import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import type { ClosedPosition } from '../../types';
import {
  closedReturnPercentFraction,
  closedReturnR,
  computeRValue,
  holdingDays,
} from './closedPositionReturns';

// Minimal ClosedPosition factory — only the fields these helpers read matter.
function closed(overrides: Partial<ClosedPosition>): ClosedPosition {
  return {
    currency: 'USD',
    realisedPnl: new Decimal('300'),
    avgEntryPrice: new Decimal('100'),
    avgExitPrice: new Decimal('130'),
    openedQuantity: new Decimal('10'),
    entryDate: '2026-01-01T00:00:00.000Z',
    lastTransactionDate: '2026-01-11T00:00:00.000Z',
    ...overrides,
  } as ClosedPosition;
}

describe('closedReturnPercentFraction', () => {
  it('returns realisedPnl / (avgEntry × |openedQty|) as a fraction', () => {
    // 300 / (100 × 10) = 0.3
    expect(closedReturnPercentFraction(closed({}))?.toFixed()).toBe('0.3');
  });

  it('is auto-signed for a short (negative openedQuantity)', () => {
    // costBasis = 100 × |−10| = 1000; 200 / 1000 = 0.2 (winning short → positive)
    const p = closed({
      openedQuantity: new Decimal('-10'),
      realisedPnl: new Decimal('200'),
    });
    expect(closedReturnPercentFraction(p)?.toFixed()).toBe('0.2');
  });

  it('agrees in sign with a negative realisedPnl (loss)', () => {
    const p = closed({ realisedPnl: new Decimal('-150') });
    expect(closedReturnPercentFraction(p)?.toFixed()).toBe('-0.15');
  });

  it('is null when avgEntryPrice is missing', () => {
    expect(
      closedReturnPercentFraction(closed({ avgEntryPrice: null })),
    ).toBeNull();
  });

  it('is null when openedQuantity is missing', () => {
    expect(
      closedReturnPercentFraction(closed({ openedQuantity: null })),
    ).toBeNull();
  });

  it('is null when the cost basis is 0 (never divides by zero)', () => {
    expect(
      closedReturnPercentFraction(closed({ avgEntryPrice: new Decimal('0') })),
    ).toBeNull();
  });
});

describe('computeRValue', () => {
  it('is NAV × R% ÷ 100', () => {
    expect(
      computeRValue(new Decimal('100000'), new Decimal('1')).toFixed(),
    ).toBe('1000');
  });
});

describe('holdingDays', () => {
  it('counts whole days from entry to close (rounded)', () => {
    expect(holdingDays(closed({}))).toBe(10); // Jan 1 → Jan 11
  });

  it('rounds intraday times to the nearest day', () => {
    const p = closed({
      entryDate: '2026-01-01T09:00:00.000Z',
      lastTransactionDate: '2026-01-05T15:00:00.000Z', // 4.25d → 4
    });
    expect(holdingDays(p)).toBe(4);
  });

  it('is 0 for a same-day round-trip, never negative', () => {
    const p = closed({
      entryDate: '2026-01-01T15:00:00.000Z',
      lastTransactionDate: '2026-01-01T09:00:00.000Z',
    });
    expect(holdingDays(p)).toBe(0);
  });

  it('is null when there is no close date', () => {
    expect(holdingDays(closed({ lastTransactionDate: null }))).toBeNull();
  });
});

describe('closedReturnR', () => {
  const rValue = new Decimal('1000');

  it('returns realisedPnl(base) / rValue when same currency', () => {
    const p = closed({ realisedPnl: new Decimal('500'), currency: 'USD' });
    expect(closedReturnR(p, 'USD', {}, rValue)?.toFixed()).toBe('0.5');
  });

  it('converts realisedPnl to base via FX before dividing', () => {
    // 100 HKD × 0.13 = 13 base; 13 / 13 = 1.0R
    const p = closed({ realisedPnl: new Decimal('100'), currency: 'HKD' });
    expect(
      closedReturnR(p, 'USD', { HKD: 0.13 }, new Decimal('13'))?.toFixed(),
    ).toBe('1');
  });

  it('keeps the sign for a loss', () => {
    const p = closed({ realisedPnl: new Decimal('-200'), currency: 'USD' });
    expect(closedReturnR(p, 'USD', {}, rValue)?.toFixed()).toBe('-0.2');
  });

  it('is null when rValue is null or ≤ 0', () => {
    const p = closed({ currency: 'USD' });
    expect(closedReturnR(p, 'USD', {}, null)).toBeNull();
    expect(closedReturnR(p, 'USD', {}, new Decimal('0'))).toBeNull();
  });

  it('is null when FX to base is unavailable (gap, not 0)', () => {
    const p = closed({ realisedPnl: new Decimal('100'), currency: 'HKD' });
    expect(closedReturnR(p, 'USD', null, rValue)).toBeNull();
    expect(closedReturnR(p, 'USD', {}, rValue)).toBeNull();
  });
});
