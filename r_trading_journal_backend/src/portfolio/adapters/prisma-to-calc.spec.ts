import { Decimal } from '../calculators/decimal';
import { CalcTransaction, CalcSplit } from '../calculators/types';
import { mergeEvents } from './prisma-to-calc';

const D = (v: string | number) => new Decimal(v);

const txn = (id: string, date: string, createdAt = date): CalcTransaction => ({
  id,
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date,
  quantity: D(1),
  price: D(1),
  fees: D(0),
  amount: D(0),
  createdAt,
});

const split = (date: string): CalcSplit => ({
  type: 'SPLIT',
  ticker: 'AAPL',
  date,
  ratio: D(2),
});

describe('mergeEvents', () => {
  it('orders by date, then SPLIT before same-day transactions', () => {
    const merged = mergeEvents(
      [
        txn('late', '2026-07-01'),
        txn('exday', '2026-06-01', '2026-06-01T09:30:00Z'),
        txn('early', '2026-01-01'),
      ],
      [split('2026-06-01')],
    );

    expect(merged.map((e) => (e.type === 'SPLIT' ? 'SPLIT' : e.id))).toEqual([
      'early',
      'SPLIT', // applied before the same-day trade
      'exday',
      'late',
    ]);
  });

  it('keeps createdAt tiebreak among same-day transactions', () => {
    const merged = mergeEvents(
      [
        txn('b', '2026-03-01', '2026-03-01T15:00:00Z'),
        txn('a', '2026-03-01', '2026-03-01T09:00:00Z'),
      ],
      [],
    );
    expect(merged.map((e) => (e.type === 'SPLIT' ? 'S' : e.id))).toEqual([
      'a',
      'b',
    ]);
  });

  it('returns transactions unchanged when there are no splits', () => {
    const merged = mergeEvents([txn('only', '2026-01-01')], []);
    expect(merged).toHaveLength(1);
    expect(merged[0].type).toBe('BUY');
  });
});
