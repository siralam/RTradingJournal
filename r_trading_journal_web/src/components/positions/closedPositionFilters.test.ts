import { describe, it, expect } from 'vitest';
import { Decimal } from '../../utils/decimal';
import type { ClosedPosition } from '../../types';
import {
  closedDateInRange,
  filterClosedPositions,
  sortClosedPositions,
  type ClosedDateRange,
} from './closedPositionFilters';

function mkClosed(over: Partial<ClosedPosition>): ClosedPosition {
  return {
    id: 'x',
    portfolioId: 'pf',
    ticker: 'AAA',
    assetType: 'STOCK',
    exchange: 'NASDAQ',
    currency: 'USD',
    entryDate: '2026-01-01T00:00:00.000Z',
    exitDate: null,
    initialStopLoss: null,
    currentStopLoss: null,
    tags: [],
    remarks: null,
    cryptoAssetId: null,
    exchangeId: null,
    canonicalSymbol: null,
    benchmark: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastTransactionDate: '2026-02-01T00:00:00.000Z',
    realisedPnl: new Decimal('100'),
    avgEntryPrice: new Decimal('10'),
    avgExitPrice: new Decimal('11'),
    openedQuantity: new Decimal('100'),
    ...over,
  };
}

const now = new Date('2026-06-15T12:00:00.000Z');
const range = (
  preset: ClosedDateRange['preset'],
  from = '',
  to = '',
): ClosedDateRange => ({ preset, custom: { from, to } });

describe('closedDateInRange', () => {
  it("'all' matches everything, including a null close date", () => {
    expect(closedDateInRange('2020-01-01T00:00:00Z', range('all'), now)).toBe(
      true,
    );
    expect(closedDateInRange(null, range('all'), now)).toBe(true);
  });

  it('null close date never matches a bounded window', () => {
    expect(closedDateInRange(null, range('ytd'), now)).toBe(false);
    expect(closedDateInRange(null, range('30d'), now)).toBe(false);
    expect(
      closedDateInRange(null, range('custom', '2026-01-01', '2026-12-31'), now),
    ).toBe(false);
  });

  it('YTD includes this year, excludes last year', () => {
    expect(closedDateInRange('2026-02-01T00:00:00Z', range('ytd'), now)).toBe(
      true,
    );
    expect(closedDateInRange('2025-12-31T00:00:00Z', range('ytd'), now)).toBe(
      false,
    );
  });

  it('30D includes within the trailing window, excludes older', () => {
    expect(closedDateInRange('2026-06-01T00:00:00Z', range('30d'), now)).toBe(
      true,
    );
    expect(closedDateInRange('2026-04-01T00:00:00Z', range('30d'), now)).toBe(
      false,
    );
  });

  it('custom compares the calendar date inclusive of both bounds', () => {
    const r = range('custom', '2026-03-01', '2026-03-31');
    expect(closedDateInRange('2026-03-01T23:00:00Z', r, now)).toBe(true);
    expect(closedDateInRange('2026-03-31T00:00:00Z', r, now)).toBe(true);
    expect(closedDateInRange('2026-02-28T00:00:00Z', r, now)).toBe(false);
    expect(closedDateInRange('2026-04-01T00:00:00Z', r, now)).toBe(false);
  });

  it('custom with only a from bound is open-ended forward', () => {
    const r = range('custom', '2026-03-01', '');
    expect(closedDateInRange('2026-12-01T00:00:00Z', r, now)).toBe(true);
    expect(closedDateInRange('2026-01-01T00:00:00Z', r, now)).toBe(false);
  });
});

const allRange: ClosedDateRange = {
  preset: 'all',
  custom: { from: '', to: '' },
};

describe('filterClosedPositions', () => {
  const base = {
    search: '',
    filter: 'all' as const,
    range: allRange,
    now,
    tagNameById: { t1: 'swing' },
  };

  it('wins keeps only positive P&L; losses only negative; breakeven in neither', () => {
    const rows = [
      mkClosed({ id: 'win', realisedPnl: new Decimal('5') }),
      mkClosed({ id: 'loss', realisedPnl: new Decimal('-5') }),
      mkClosed({ id: 'flat', realisedPnl: new Decimal('0') }),
    ];
    expect(
      filterClosedPositions(rows, { ...base, filter: 'wins' }).map((r) => r.id),
    ).toEqual(['win']);
    expect(
      filterClosedPositions(rows, { ...base, filter: 'losses' }).map(
        (r) => r.id,
      ),
    ).toEqual(['loss']);
  });

  it('search matches ticker and tag name (lowercased query)', () => {
    const rows = [
      mkClosed({ id: 'a', ticker: 'TSLA', tags: [] }),
      mkClosed({ id: 'b', ticker: 'AAPL', tags: ['t1'] }),
    ];
    expect(
      filterClosedPositions(rows, { ...base, search: 'tsla' }).map((r) => r.id),
    ).toEqual(['a']);
    expect(
      filterClosedPositions(rows, { ...base, search: 'swing' }).map(
        (r) => r.id,
      ),
    ).toEqual(['b']);
  });

  it('applies the date range', () => {
    const rows = [
      mkClosed({ id: 'old', lastTransactionDate: '2025-01-01T00:00:00Z' }),
      mkClosed({ id: 'new', lastTransactionDate: '2026-02-01T00:00:00Z' }),
    ];
    expect(
      filterClosedPositions(rows, {
        ...base,
        range: { preset: 'ytd', custom: { from: '', to: '' } },
      }).map((r) => r.id),
    ).toEqual(['new']);
  });
});

describe('sortClosedPositions', () => {
  const params = {
    sortBy: 'realisedPnl' as const,
    sortDir: 'desc' as const,
    baseCurrency: 'USD',
    fxRates: {} as Record<string, number> | null,
  };

  it('sorts by realisedPnl desc then asc', () => {
    const rows = [
      mkClosed({ id: 'lo', realisedPnl: new Decimal('10') }),
      mkClosed({ id: 'hi', realisedPnl: new Decimal('90') }),
      mkClosed({ id: 'mid', realisedPnl: new Decimal('50') }),
    ];
    expect(sortClosedPositions(rows, params).map((r) => r.id)).toEqual([
      'hi',
      'mid',
      'lo',
    ]);
    expect(
      sortClosedPositions(rows, { ...params, sortDir: 'asc' }).map((r) => r.id),
    ).toEqual(['lo', 'mid', 'hi']);
  });

  it('converts realisedPnl to base via FX before comparing', () => {
    // 1000 HKD * 0.1 = 100 base < 150 USD. Desc → usd first.
    const rows = [
      mkClosed({
        id: 'hkd',
        currency: 'HKD',
        realisedPnl: new Decimal('1000'),
      }),
      mkClosed({ id: 'usd', currency: 'USD', realisedPnl: new Decimal('150') }),
    ];
    expect(
      sortClosedPositions(rows, { ...params, fxRates: { HKD: 0.1 } }).map(
        (r) => r.id,
      ),
    ).toEqual(['usd', 'hkd']);
  });

  it('null Return % rows sort LAST in both directions', () => {
    const rows = [
      mkClosed({ id: 'gap', openedQuantity: null, avgEntryPrice: null }),
      mkClosed({
        id: 'win',
        realisedPnl: new Decimal('100'),
        avgEntryPrice: new Decimal('10'),
        openedQuantity: new Decimal('100'),
      }),
    ];
    const opts = { ...params, sortBy: 'returnPercent' as const };
    expect(sortClosedPositions(rows, opts).map((r) => r.id)).toEqual([
      'win',
      'gap',
    ]);
    expect(
      sortClosedPositions(rows, { ...opts, sortDir: 'asc' }).map((r) => r.id),
    ).toEqual(['win', 'gap']); // gap still last, not first
  });

  it('null exit date sorts last when sorting by exit date', () => {
    const rows = [
      mkClosed({ id: 'nodate', lastTransactionDate: null }),
      mkClosed({ id: 'dated', lastTransactionDate: '2026-03-01T00:00:00Z' }),
    ];
    expect(
      sortClosedPositions(rows, { ...params, sortBy: 'exitDate' }).map(
        (r) => r.id,
      ),
    ).toEqual(['dated', 'nodate']);
  });

  it('breaks ties by most-recent close then newest created', () => {
    const rows = [
      mkClosed({
        id: 'older',
        realisedPnl: new Decimal('50'),
        lastTransactionDate: '2026-01-10T00:00:00Z',
      }),
      mkClosed({
        id: 'newer',
        realisedPnl: new Decimal('50'),
        lastTransactionDate: '2026-05-10T00:00:00Z',
      }),
    ];
    expect(sortClosedPositions(rows, params).map((r) => r.id)).toEqual([
      'newer',
      'older',
    ]);
  });
});
