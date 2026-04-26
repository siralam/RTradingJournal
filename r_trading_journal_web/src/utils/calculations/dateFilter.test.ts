import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { Decimal } from '../decimal';
import { Transaction } from '../../types';
import { filterTransactionsByDate, getDateRangeFromFilter } from './dateFilter';

const txn = (date: string): Transaction => ({
  id: date,
  positionId: 'p',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date,
  quantity: new Decimal(1),
  price: new Decimal(1),
  fees: new Decimal(0),
  amount: new Decimal(0),
  tags: [],
  createdAt: '',
});

describe('dateFilter', () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-15T12:00:00Z'));
  });
  afterAll(() => vi.useRealTimers());

  it('ALL returns all transactions', () => {
    const list = [txn('2020-01-01'), txn('2026-04-10')];
    expect(filterTransactionsByDate(list, 'ALL')).toEqual(list);
  });

  it('1M filters to last ~month', () => {
    const list = [txn('2026-01-01'), txn('2026-03-20'), txn('2026-04-10')];
    const result = filterTransactionsByDate(list, '1M');
    expect(result.map((t) => t.date)).toEqual(['2026-03-20', '2026-04-10']);
  });

  it('YTD returns transactions since Jan 1 of current year', () => {
    const list = [txn('2025-12-31'), txn('2026-01-01'), txn('2026-04-10')];
    const result = filterTransactionsByDate(list, 'YTD');
    expect(result.map((t) => t.date)).toEqual(['2026-01-01', '2026-04-10']);
  });

  it('1Y filters to last year', () => {
    const list = [txn('2024-12-01'), txn('2025-05-01'), txn('2026-04-10')];
    const result = filterTransactionsByDate(list, '1Y');
    expect(result.map((t) => t.date)).toEqual(['2025-05-01', '2026-04-10']);
  });

  it('getDateRangeFromFilter returns start/end for known filters', () => {
    const { start, end } = getDateRangeFromFilter('YTD');
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(0);
    expect(start.getDate()).toBe(1);
    expect(end.getFullYear()).toBe(2026);
  });
});
