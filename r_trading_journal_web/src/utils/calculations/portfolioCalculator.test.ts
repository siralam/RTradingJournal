import { describe, it, expect } from 'vitest';
import { Decimal, ZERO } from '../decimal';
import { Cashflow, Position, Transaction } from '../../types';
import {
  computeCashAndPnlAdjustment,
  computeMarketExposure,
  computePortfolioTotalPnl,
  computeTWRR,
  calculatePortfolioMetrics,
} from './portfolioCalculator';

const D = (v: string | number) => new Decimal(v);

const cf = (
  type: Cashflow['type'],
  amount: string,
  currency = 'USD',
): Cashflow => ({
  id: 'c',
  type,
  date: '2026-01-01',
  currency,
  amount: D(amount),
  tags: [],
  createdAt: '',
});

const txn = (overrides: Partial<Transaction>): Transaction => ({
  id: 't',
  positionId: 'p',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date: '2026-01-01',
  quantity: null,
  price: null,
  fees: D(0),
  amount: D(0),
  tags: [],
  createdAt: '',
  ...overrides,
});

const pos = (overrides: Partial<Position>): Position => ({
  id: 'p',
  ticker: 'AAPL',
  assetType: 'STOCK',
  exchange: 'NASDAQ',
  currency: 'USD',
  entryDate: '',
  exitDate: null,
  initialStopLoss: null,
  currentStopLoss: null,
  tags: [],
  remarks: '',
  coinGeckoId: null,
  exchangeId: null,
  canonicalSymbol: null,
  createdAt: '',
  quantity: ZERO,
  initialEntry: null,
  avgEntry: ZERO,
  currentPrice: null,
  marketValue: ZERO,
  marketValueInBase: ZERO,
  totalPnl: ZERO,
  unrealisedPnl: ZERO,
  realisedPnl: ZERO,
  percentOfNav: ZERO,
  riskInR: null,
  positionSizeInR: null,
  isOpen: false,
  ...overrides,
});

describe('computeCashAndPnlAdjustment — cashflows', () => {
  it('DEPOSIT increases cash only; WITHDRAWAL decreases cash only', () => {
    const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
      [],
      [cf('DEPOSIT', '1000'), cf('WITHDRAWAL', '200')],
      {},
      {},
    );
    expect(cashBalance.toFixed()).toBe('800');
    expect(pnlAdjustment.toFixed()).toBe('0');
  });

  it('PROFIT increases cash AND pnl; COST decreases both', () => {
    const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
      [],
      [cf('PROFIT', '100'), cf('COST', '30')],
      {},
      {},
    );
    expect(cashBalance.toFixed()).toBe('70');
    expect(pnlAdjustment.toFixed()).toBe('70');
  });

  it('applies fxRate when cashflow is in non-base currency', () => {
    const { cashBalance } = computeCashAndPnlAdjustment(
      [],
      [cf('DEPOSIT', '1000', 'HKD')],
      { HKD: 0.128 },
      {},
    );
    expect(cashBalance.toFixed()).toBe('128');
  });
});

describe('computeCashAndPnlAdjustment — transactions', () => {
  it('BUY reduces cash by (quantity*price+fees)*fx', () => {
    const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
      [txn({ type: 'BUY', quantity: D(10), price: D(100), fees: D(5) })],
      [],
      {},
      { AAPL: 'USD' },
    );
    expect(cashBalance.toFixed()).toBe('-1005');
    expect(pnlAdjustment.toFixed()).toBe('0');
  });

  it('SELL increases cash by (quantity*price-fees)*fx', () => {
    const { cashBalance } = computeCashAndPnlAdjustment(
      [txn({ type: 'SELL', quantity: D(10), price: D(100), fees: D(5) })],
      [],
      {},
      { AAPL: 'USD' },
    );
    expect(cashBalance.toFixed()).toBe('995');
  });

  it('DIVIDEND affects both cash AND pnl', () => {
    const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
      [txn({ type: 'DIVIDEND', amount: D(50) })],
      [],
      {},
      { AAPL: 'USD' },
    );
    expect(cashBalance.toFixed()).toBe('50');
    expect(pnlAdjustment.toFixed()).toBe('50');
  });

  it('OTHERS affects both cash AND pnl (can be negative)', () => {
    const { cashBalance, pnlAdjustment } = computeCashAndPnlAdjustment(
      [txn({ type: 'OTHERS', amount: D(-25) })],
      [],
      {},
      { AAPL: 'USD' },
    );
    expect(cashBalance.toFixed()).toBe('-25');
    expect(pnlAdjustment.toFixed()).toBe('-25');
  });

  it('converts transactions to base currency via tickerCurrencies + fxRates', () => {
    const { cashBalance } = computeCashAndPnlAdjustment(
      [
        txn({
          type: 'BUY',
          ticker: '2828.HK',
          quantity: D(100),
          price: D(10),
          fees: D(0),
        }),
      ],
      [],
      { HKD: 0.128 },
      { '2828.HK': 'HKD' },
    );
    expect(cashBalance.toFixed()).toBe('-128');
  });
});

describe('computeMarketExposure', () => {
  it('sums marketValueInBase for open positions only', () => {
    const result = computeMarketExposure([
      pos({ isOpen: true, marketValueInBase: D(1000) }),
      pos({ isOpen: false, marketValueInBase: D(500) }),
      pos({ isOpen: true, marketValueInBase: D(250) }),
    ]);
    expect(result.toFixed()).toBe('1250');
  });
});

describe('computePortfolioTotalPnl', () => {
  it('Σ (position.totalPnl × fxRate) + pnlAdjustment', () => {
    const result = computePortfolioTotalPnl(
      [
        pos({ currency: 'USD', totalPnl: D(100) }),
        pos({ currency: 'HKD', totalPnl: D(100) }),
      ],
      { HKD: 0.128 },
      D(50),
    );
    // 100*1 + 100*0.128 + 50 = 162.8
    expect(result.toFixed()).toBe('162.8');
  });
});

describe('computeTWRR', () => {
  it('(nav − invested) / invested × 100', () => {
    const result = computeTWRR(
      [cf('DEPOSIT', '10000'), cf('WITHDRAWAL', '2000')],
      D(10000),
      {},
    );
    // invested = 8000; (10000-8000)/8000*100 = 25
    expect(result.toFixed()).toBe('25');
  });

  it('returns 0 when totalInvested is zero', () => {
    expect(computeTWRR([], D(1000), {}).toFixed()).toBe('0');
    expect(
      computeTWRR(
        [cf('DEPOSIT', '1000'), cf('WITHDRAWAL', '1000')],
        D(500),
        {},
      ).toFixed(),
    ).toBe('0');
  });
});

describe('calculatePortfolioMetrics orchestration', () => {
  it('composes nav = cash + exposure, totalPnl, twrr', () => {
    const metrics = calculatePortfolioMetrics(
      [txn({ type: 'DIVIDEND', amount: D(50) })],
      [cf('DEPOSIT', '10000')],
      [
        pos({
          isOpen: true,
          currency: 'USD',
          marketValueInBase: D(500),
          totalPnl: D(100),
        }),
      ],
      {},
      { AAPL: 'USD' },
    );
    expect(metrics.cashBalance.toFixed()).toBe('10050');
    expect(metrics.marketExposure.toFixed()).toBe('500');
    expect(metrics.nav.toFixed()).toBe('10550');
    // totalPnl = 100*1 + 50 (pnlAdjustment) = 150
    expect(metrics.totalPnl.toFixed()).toBe('150');
    // twrr = (10550-10000)/10000*100 = 5.5
    expect(metrics.twrr.toFixed()).toBe('5.5');
  });
});
