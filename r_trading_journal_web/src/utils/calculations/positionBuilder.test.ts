import { describe, it, expect } from 'vitest';
import { Decimal, ZERO } from '../decimal';
import { Transaction } from '../../types';
import { buildPositions } from './positionBuilder';

const D = (v: string | number) => new Decimal(v);

const buy = (
  ticker: string,
  quantity: string,
  price: string,
  date = '2026-01-01',
): Transaction => ({
  id: ticker + date,
  positionId: ticker,
  type: 'BUY',
  ticker,
  assetType: 'STOCK',
  date,
  quantity: D(quantity),
  price: D(price),
  fees: D(0),
  amount: D(0),
  tags: [],
  createdAt: '',
});

describe('buildPositions', () => {
  it('returns no positions when there are no BUY/SELL transactions', () => {
    const result = buildPositions({
      transactions: [],
      currentPrices: {},
      positionTags: {},
      positionMetadata: {},
      rPercentage: D(1),
      nav: D(100000),
    });
    expect(result).toEqual([]);
  });

  it('builds one Position per ticker with pnl and marketValueInBase', () => {
    const result = buildPositions({
      transactions: [buy('AAPL', '10', '100')],
      currentPrices: { AAPL: 150 },
      positionTags: { AAPL: ['tag1'] },
      positionMetadata: { AAPL: { id: 'p1', currency: 'USD' } },
      rPercentage: D(1),
      nav: D(100000),
    });
    expect(result).toHaveLength(1);
    const p = result[0];
    expect(p.ticker).toBe('AAPL');
    expect(p.quantity.toFixed()).toBe('10');
    expect(p.avgEntry.toFixed()).toBe('100');
    expect(p.currentPrice!.toFixed()).toBe('150');
    expect(p.marketValue.toFixed()).toBe('1500');
    expect(p.marketValueInBase.toFixed()).toBe('1500');
    expect(p.unrealisedPnl.toFixed()).toBe('500');
    expect(p.tags).toEqual(['tag1']);
    expect(p.isOpen).toBe(true);
  });

  it('applies fx rate to marketValueInBase for non-base currency', () => {
    const result = buildPositions({
      transactions: [buy('2828.HK', '100', '10')],
      currentPrices: { '2828.HK': 12 },
      positionTags: {},
      positionMetadata: { '2828.HK': { currency: 'HKD' } },
      rPercentage: D(1),
      nav: D(100000),
      fxRates: { HKD: 0.128 },
    });
    // marketValue = 100 * 12 = 1200 HKD; * 0.128 = 153.6 base
    expect(result[0].marketValueInBase.toFixed()).toBe('153.6');
  });

  it('computes percentOfNav when nav > 0; zero when nav = 0', () => {
    const input = {
      transactions: [buy('AAPL', '10', '100')],
      currentPrices: { AAPL: 200 },
      positionTags: {},
      positionMetadata: { AAPL: { currency: 'USD' } },
      rPercentage: D(1),
    };
    const withNav = buildPositions({ ...input, nav: D(10000) });
    expect(withNav[0].percentOfNav.toFixed()).toBe('20');
    const zeroNav = buildPositions({ ...input, nav: ZERO });
    expect(zeroNav[0].percentOfNav.toFixed()).toBe('0');
  });

  it('computes riskInR from currentStopLoss; null when no stop', () => {
    const result = buildPositions({
      transactions: [buy('AAPL', '10', '100')],
      currentPrices: { AAPL: 150 },
      positionTags: {},
      positionMetadata: {
        AAPL: {
          currency: 'USD',
          currentStopLoss: D(140),
          initialStopLoss: D(90),
        },
      },
      rPercentage: D(1),
      nav: D(100000),
    });
    // rValue = 100000 * 1 / 100 = 1000
    // riskInR = (150 - 140) * 10 * 1 / 1000 = 0.1
    expect(result[0].riskInR!.toFixed()).toBe('0.1');
    // positionSizeInR = (initialEntry 100 - 90) * 10 * 1 / 1000 = 0.1
    expect(result[0].positionSizeInR!.toFixed()).toBe('0.1');
    expect(result[0].initialEntry!.toFixed()).toBe('100');
  });

  it('initialEntry tiebreaks same-datetime trades by createdAt ascending', () => {
    const earlier: Transaction = {
      ...buy('AAPL', '10', '100', '2026-01-01'),
      id: 'b',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const later: Transaction = {
      ...buy('AAPL', '10', '200', '2026-01-01'),
      id: 'a',
      createdAt: '2026-01-01T00:00:01.000Z',
    };
    // Pass them in the "wrong" order to prove tiebreak is on createdAt, not array order.
    const result = buildPositions({
      transactions: [later, earlier],
      currentPrices: { AAPL: 200 },
      positionTags: {},
      positionMetadata: { AAPL: { currency: 'USD' } },
      rPercentage: D(1),
      nav: D(100000),
    });
    expect(result[0].initialEntry!.toFixed()).toBe('100');
  });

  it('initialEntry is the first BUY price; avgEntry blends subsequent fills', () => {
    const result = buildPositions({
      transactions: [
        buy('AAPL', '10', '100', '2026-01-01'),
        buy('AAPL', '10', '200', '2026-01-02'),
      ],
      currentPrices: { AAPL: 200 },
      positionTags: {},
      positionMetadata: {
        AAPL: { currency: 'USD', initialStopLoss: D(90) },
      },
      rPercentage: D(1),
      nav: D(100000),
    });
    // avgEntry = (10*100 + 10*200) / 20 = 150; initialEntry stays at 100.
    expect(result[0].avgEntry.toFixed()).toBe('150');
    expect(result[0].initialEntry!.toFixed()).toBe('100');
    // positionSizeInR uses initialEntry (100), not avgEntry (150).
    // (100 - 90) * 20 * 1 / 1000 = 0.2
    expect(result[0].positionSizeInR!.toFixed()).toBe('0.2');
  });

  it('currentPrice=null (ticker missing from currentPrices) → null currentPrice', () => {
    const result = buildPositions({
      transactions: [buy('AAPL', '10', '100')],
      currentPrices: {},
      positionTags: {},
      positionMetadata: { AAPL: { currency: 'USD' } },
      rPercentage: D(1),
      nav: D(100000),
    });
    expect(result[0].currentPrice).toBeNull();
    expect(result[0].marketValue.toFixed()).toBe('0');
  });

  it('skips malformed transactions (missing quantity/price/ticker)', () => {
    const result = buildPositions({
      transactions: [
        { ...buy('AAPL', '10', '100'), quantity: null },
        { ...buy('AAPL', '10', '100'), ticker: '' },
      ],
      currentPrices: {},
      positionTags: {},
      positionMetadata: {},
      rPercentage: D(1),
      nav: D(100000),
    });
    expect(result).toEqual([]);
  });
});
