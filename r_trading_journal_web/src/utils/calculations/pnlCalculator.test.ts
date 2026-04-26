import { describe, it, expect } from 'vitest';
import { Decimal } from '../decimal';
import { Transaction } from '../../types';
import {
  applyTransactionToPnl,
  derivePnl,
  emptyAccumulator,
} from './pnlCalculator';

const D = (v: string | number) => new Decimal(v);

const buy = (quantity: string, price: string, fees = '0'): Transaction => ({
  id: 't',
  positionId: 'p',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date: '2026-01-01',
  quantity: D(quantity),
  price: D(price),
  fees: D(fees),
  amount: D(0),
  tags: [],
  createdAt: '',
});
const sell = (quantity: string, price: string, fees = '0'): Transaction => ({
  ...buy(quantity, price, fees),
  type: 'SELL',
});

describe('emptyAccumulator', () => {
  it('returns zeroed accumulator with ticker+assetType', () => {
    const acc = emptyAccumulator('AAPL', 'STOCK');
    expect(acc.ticker).toBe('AAPL');
    expect(acc.assetType).toBe('STOCK');
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.totalCost.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('0');
  });
});

describe('applyTransactionToPnl — BUY', () => {
  it('adds quantity and cost (incl fees)', () => {
    const acc = applyTransactionToPnl(
      emptyAccumulator('AAPL', 'STOCK'),
      buy('10', '100', '5'),
    );
    expect(acc.quantity.toFixed()).toBe('10');
    expect(acc.totalCost.toFixed()).toBe('1005');
    expect(acc.realisedPnl.toFixed()).toBe('0');
  });

  it('accumulates multiple BUYs — totalCost drives weighted avg', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, buy('10', '200'));
    expect(acc.quantity.toFixed()).toBe('20');
    expect(acc.totalCost.toFixed()).toBe('3000');
    const pnl = derivePnl(acc, D(300));
    expect(pnl.avgEntry.toFixed()).toBe('150');
  });

  it('skips malformed transactions (missing quantity or price)', () => {
    const acc0 = emptyAccumulator('AAPL', 'STOCK');
    const bad: Transaction = { ...buy('10', '100'), quantity: null };
    expect(applyTransactionToPnl(acc0, bad)).toBe(acc0);
  });
});

describe('applyTransactionToPnl — SELL', () => {
  it('reduces quantity and realises pnl (proceeds - cost basis)', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('4', '150', '2'));
    expect(acc.quantity.toFixed()).toBe('6');
    // costBasis = 4 * 100 = 400; proceeds = 4*150 - 2 = 598; realised = 198
    expect(acc.realisedPnl.toFixed()).toBe('198');
    expect(acc.totalCost.toFixed()).toBe('600');
  });

  it('full SELL zeroes quantity and leaves realised pnl', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('200');
  });

  it('ignores SELL when accumulator has no quantity', () => {
    const acc = applyTransactionToPnl(
      emptyAccumulator('AAPL', 'STOCK'),
      sell('1', '100'),
    );
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('0');
  });
});

describe('derivePnl', () => {
  it('open position with current price yields marketValue/unrealised/totalPnl', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const pnl = derivePnl(acc, D(150));
    expect(pnl.isOpen).toBe(true);
    expect(pnl.marketValue.toFixed()).toBe('1500');
    expect(pnl.avgEntry.toFixed()).toBe('100');
    expect(pnl.unrealisedPnl.toFixed()).toBe('500');
    expect(pnl.totalPnl.toFixed()).toBe('500');
  });

  it('currentPrice=null yields zero marketValue/unrealised', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const pnl = derivePnl(acc, null);
    expect(pnl.marketValue.toFixed()).toBe('0');
    expect(pnl.unrealisedPnl.toFixed()).toBe('-1000');
  });

  it('closed position (quantity=0) has no avgEntry/unrealised, totalPnl=realised', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    const pnl = derivePnl(acc, D(500));
    expect(pnl.isOpen).toBe(false);
    expect(pnl.avgEntry.toFixed()).toBe('0');
    expect(pnl.unrealisedPnl.toFixed()).toBe('0');
    expect(pnl.totalPnl.toFixed()).toBe('200');
  });
});
