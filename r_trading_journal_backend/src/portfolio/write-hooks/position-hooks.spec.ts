import { Prisma } from '@prisma/client';
import { recomputePositionDenormalized } from './position-hooks';

/**
 * Direct unit coverage for the replay hook. Each test feeds a synthetic
 * position + transaction list through a thin Prisma-tx mock and asserts the
 * `position.update` call carries the right denormalized values.
 *
 * Cases covered:
 *   - empty txn list (closed → zero state, lastTransactionDate=null)
 *   - DIVIDEND only (quantity stays 0, realisedPnl = Σ amount, lastTransactionDate set)
 *   - OTHERS only with mixed signs (positive + negative amounts)
 *   - mixed BUY/SELL: path-dependent realisedPnl + close
 *   - mixed BUY + DIVIDEND: dividend lands in realisedPnl alongside trade P&L
 *   - fully-closed: averageEntryPrice resets to 0
 *   - archived txn must NOT influence current state
 */

const D = (s: string | number) => new Prisma.Decimal(s);

function makePosition(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'pos-1',
    portfolioId: 'portfolio-1',
    ticker: 'AAPL',
    assetType: 'STOCK',
    exchange: 'US',
    currency: 'USD',
    entryDate: new Date('2026-01-01T00:00:00.000Z'),
    exitDate: null,
    initialStopLoss: null,
    currentStopLoss: null,
    tags: [],
    remarks: null,
    benchmark: null,
    targetNavPercent: null,
    cryptoAssetId: null,
    exchangeId: 'ex-us',
    canonicalSymbol: 'AAPL',
    currentQuantity: D(0),
    averageEntryPrice: D(0),
    realisedPnl: D(0),
    lastTransactionDate: null,
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeTxn(overrides: Partial<Record<string, unknown>>) {
  return {
    id: 'txn-x',
    portfolioId: 'portfolio-1',
    positionId: 'pos-1',
    type: 'BUY',
    ticker: 'AAPL',
    assetType: 'STOCK',
    date: new Date('2026-01-02T00:00:00.000Z'),
    quantity: null as Prisma.Decimal | null,
    price: null as Prisma.Decimal | null,
    fees: D(0),
    amount: D(0),
    remarks: null,
    tags: [],
    deletedAt: null,
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  };
}

function makeSplit(overrides: Partial<Record<string, unknown>>) {
  return {
    id: 'ca-x',
    ticker: 'AAPL',
    exDate: new Date('2026-06-01T00:00:00.000Z'),
    type: 'SPLIT',
    ratio: D(1),
    source: 'yahoo',
    ...overrides,
  };
}

function makeTx(
  position: ReturnType<typeof makePosition>,
  txns: unknown[],
  splits: unknown[] = [],
) {
  return {
    position: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(position),
      update: jest.fn().mockResolvedValue({}),
    },
    transaction: {
      findMany: jest.fn().mockResolvedValue(txns),
    },
    corporateAction: {
      findMany: jest.fn().mockResolvedValue(splits),
    },
  } as unknown as Prisma.TransactionClient & {
    position: { update: jest.Mock };
    transaction: { findMany: jest.Mock };
    corporateAction: { findMany: jest.Mock };
  };
}

describe('recomputePositionDenormalized', () => {
  it('writes zero state when the position has no transactions', async () => {
    const tx = makeTx(makePosition(), []);

    await recomputePositionDenormalized(tx, 'pos-1');

    const updateMock = (tx as unknown as { position: { update: jest.Mock } })
      .position.update;
    expect(updateMock).toHaveBeenCalledTimes(1);
    const data = (
      updateMock.mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('0');
    expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('0');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('0');
    expect(data.lastTransactionDate).toBeNull();
    // Lifetime aggregates: null (never 0) when no legs occurred.
    expect(data.lifetimeAvgEntryPrice).toBeNull();
    expect(data.lifetimeAvgExitPrice).toBeNull();
    expect(data.openedQuantity).toBeNull();
  });

  it('DIVIDEND-only: quantity stays 0, lastTransactionDate set, realisedPnl = Σ amount', async () => {
    // Dividends are extracted from share price (which reduces unrealised P&L),
    // but the dividend itself is a real gain produced by holding the position.
    // So the calculator accumulates `txn.amount` straight into realisedPnl.
    const txns = [
      makeTxn({
        id: 't1',
        type: 'DIVIDEND',
        date: new Date('2026-02-01T00:00:00.000Z'),
        amount: D(50),
      }),
      makeTxn({
        id: 't2',
        type: 'DIVIDEND',
        date: new Date('2026-03-01T00:00:00.000Z'),
        amount: D(75),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('0');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('125');
    expect(data.lastTransactionDate).toEqual(
      new Date('2026-03-01T00:00:00.000Z'),
    );
  });

  it('OTHERS-only: quantity stays 0, realisedPnl sums signed amounts', async () => {
    // OTHERS is a user-controlled, signed adjustment (corporate actions,
    // manual P&L tweaks, etc.). Same accumulator treatment as DIVIDEND.
    const txns = [
      makeTxn({
        id: 't1',
        type: 'OTHERS',
        date: new Date('2026-02-01T00:00:00.000Z'),
        amount: D(40),
      }),
      makeTxn({
        id: 't2',
        type: 'OTHERS',
        date: new Date('2026-03-01T00:00:00.000Z'),
        amount: D('-15.5'),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('0');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('24.5');
  });

  it('mixed BUY + DIVIDEND: dividend adds to realisedPnl alongside trade P&L', async () => {
    // BUY 10 @ 100 (cost basis 1000), DIVIDEND 30, SELL 5 @ 120 (realised 100).
    // Expected realisedPnl = 100 (trade) + 30 (dividend) = 130.
    const txns = [
      makeTxn({
        id: 't1',
        type: 'BUY',
        date: new Date('2026-01-10T00:00:00.000Z'),
        quantity: D(10),
        price: D(100),
        fees: D(0),
      }),
      makeTxn({
        id: 't2',
        type: 'DIVIDEND',
        date: new Date('2026-01-20T00:00:00.000Z'),
        amount: D(30),
      }),
      makeTxn({
        id: 't3',
        type: 'SELL',
        date: new Date('2026-02-10T00:00:00.000Z'),
        quantity: D(5),
        price: D(120),
        fees: D(0),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('5');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('130');
  });

  it('mixed BUY + SELL: realisedPnl reflects path-dependent close, currentQuantity reflects net', async () => {
    // BUY 10 @ 100 (cost basis 1000, no fees)
    // SELL 5 @ 120 (proceeds 600 - 0 fees → realised = 600 - 500 = 100)
    // Net: quantity 5 long @ avg 100, realisedPnl 100, lastTxn = SELL date.
    const txns = [
      makeTxn({
        id: 't1',
        type: 'BUY',
        date: new Date('2026-01-10T00:00:00.000Z'),
        quantity: D(10),
        price: D(100),
        fees: D(0),
      }),
      makeTxn({
        id: 't2',
        type: 'SELL',
        date: new Date('2026-02-10T00:00:00.000Z'),
        quantity: D(5),
        price: D(120),
        fees: D(0),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('5');
    expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('100');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('100');
    expect(data.lastTransactionDate).toEqual(
      new Date('2026-02-10T00:00:00.000Z'),
    );
  });

  it('fully-closed position: averageEntryPrice resets to 0', async () => {
    // BUY 10 @ 100, then SELL 10 @ 110 — fully closed.
    const txns = [
      makeTxn({
        id: 't1',
        type: 'BUY',
        date: new Date('2026-01-10T00:00:00.000Z'),
        quantity: D(10),
        price: D(100),
        fees: D(0),
      }),
      makeTxn({
        id: 't2',
        type: 'SELL',
        date: new Date('2026-02-10T00:00:00.000Z'),
        quantity: D(10),
        price: D(110),
        fees: D(0),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('0');
    expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('0');
    expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('100');
  });

  it('persists lifetime aggregates: VWAP entry/exit + signed opened quantity', async () => {
    // BUY 6 @ 100, BUY 4 @ 150 (avg entry 120), SELL 10 @ 130 (exit 130).
    const txns = [
      makeTxn({
        id: 't1',
        type: 'BUY',
        date: new Date('2026-01-10T00:00:00.000Z'),
        quantity: D(6),
        price: D(100),
      }),
      makeTxn({
        id: 't2',
        type: 'BUY',
        date: new Date('2026-01-12T00:00:00.000Z'),
        quantity: D(4),
        price: D(150),
      }),
      makeTxn({
        id: 't3',
        type: 'SELL',
        date: new Date('2026-02-10T00:00:00.000Z'),
        quantity: D(10),
        price: D(130),
      }),
    ];
    const tx = makeTx(makePosition(), txns);

    await recomputePositionDenormalized(tx, 'pos-1');

    const data = (
      (tx as unknown as { position: { update: jest.Mock } }).position.update
        .mock.calls as [{ data: Record<string, unknown> }][]
    )[0][0].data;
    expect((data.lifetimeAvgEntryPrice as Prisma.Decimal).toString()).toBe(
      '120',
    ); // (600 + 600) / 10
    expect((data.lifetimeAvgExitPrice as Prisma.Decimal).toString()).toBe(
      '130',
    );
    expect((data.openedQuantity as Prisma.Decimal).toString()).toBe('10');
  });

  it('replay query filters deletedAt: null (archived txns must not feed the accumulator)', async () => {
    const tx = makeTx(makePosition(), []);

    await recomputePositionDenormalized(tx, 'pos-1');

    const findManyMock = (
      tx as unknown as { transaction: { findMany: jest.Mock } }
    ).transaction.findMany;
    const where = (
      findManyMock.mock.calls as [{ where: Record<string, unknown> }][]
    )[0][0].where;
    expect(where).toMatchObject({ positionId: 'pos-1', deletedAt: null });
  });

  describe('split-aware replay (design §6.2)', () => {
    const dataOf = (tx: ReturnType<typeof makeTx>) =>
      (
        (tx as unknown as { position: { update: jest.Mock } }).position.update
          .mock.calls as [{ data: Record<string, unknown> }][]
      )[0][0].data;

    it('forward split: quantity ×r, avgEntry ÷r, realisedPnl untouched', async () => {
      // BUY 10 @ 100 then 4-for-1 split → 40 sh @ 25 avg.
      const txns = [
        makeTxn({
          id: 't1',
          type: 'BUY',
          quantity: D(10),
          price: D(100),
          date: new Date('2026-01-02T00:00:00.000Z'),
        }),
      ];
      const splits = [
        makeSplit({ ratio: D(4), exDate: new Date('2026-06-01') }),
      ];
      const tx = makeTx(makePosition(), txns, splits);

      await recomputePositionDenormalized(tx, 'pos-1');

      const data = dataOf(tx);
      expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('40');
      expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('25');
      expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('0');
    });

    it('reverse split (1-for-8 → r=0.125): quantity shrinks, avg cost rises', async () => {
      const txns = [
        makeTxn({
          id: 't1',
          type: 'BUY',
          quantity: D(80),
          price: D(2),
          date: new Date('2026-01-02T00:00:00.000Z'),
        }),
      ];
      const splits = [
        makeSplit({ ratio: D('0.125'), exDate: new Date('2026-06-01') }),
      ];
      const tx = makeTx(makePosition(), txns, splits);

      await recomputePositionDenormalized(tx, 'pos-1');

      const data = dataOf(tx);
      expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('10');
      expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('16');
    });

    it('split between two buys: only pre-split lot is adjusted', async () => {
      // BUY 10 @ 100 (Jan) → split 2:1 (Jun) → BUY 10 @ 60 (Jul).
      // After split: 20 @ 50 (cost 1000). + 10 @ 60 (cost 600) = 30 sh,
      // total cost 1600 → avg 53.333...
      const txns = [
        makeTxn({
          id: 't1',
          type: 'BUY',
          quantity: D(10),
          price: D(100),
          date: new Date('2026-01-02T00:00:00.000Z'),
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
        makeTxn({
          id: 't2',
          type: 'BUY',
          quantity: D(10),
          price: D(60),
          date: new Date('2026-07-01T00:00:00.000Z'),
          createdAt: new Date('2026-07-01T00:00:00.000Z'),
        }),
      ];
      const splits = [
        makeSplit({ ratio: D(2), exDate: new Date('2026-06-01') }),
      ];
      const tx = makeTx(makePosition(), txns, splits);

      await recomputePositionDenormalized(tx, 'pos-1');

      const data = dataOf(tx);
      expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('30');
      expect((data.averageEntryPrice as Prisma.Decimal).toFixed(4)).toBe(
        '53.3333',
      );
    });

    it('SELL then a LATER split: realised locks pre-split, split rescales only the remaining open qty', async () => {
      // BUY 10@100 (Jan); SELL 5@120 (Feb) -> realised +100, 5 sh left @ 100
      // (cost 500). 2:1 split (Jun) -> 10 sh, cost 500 unchanged -> avg 50.
      // realised stays +100 (already-closed lot is a historical cash fact,
      // never retro-adjusted — design §6.1).
      const txns = [
        makeTxn({
          id: 't1',
          type: 'BUY',
          quantity: D(10),
          price: D(100),
          date: new Date('2026-01-02T00:00:00.000Z'),
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
        makeTxn({
          id: 't2',
          type: 'SELL',
          quantity: D(5),
          price: D(120),
          date: new Date('2026-02-10T00:00:00.000Z'),
          createdAt: new Date('2026-02-10T00:00:00.000Z'),
        }),
      ];
      const splits = [
        makeSplit({ ratio: D(2), exDate: new Date('2026-06-01') }),
      ];
      const tx = makeTx(makePosition(), txns, splits);

      await recomputePositionDenormalized(tx, 'pos-1');

      const data = dataOf(tx);
      expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('10');
      expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('50');
      expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('100');
    });

    it('same-day split + position-closing SELL: trade is post-split (realised 350)', async () => {
      // BUY 10@100; on the ex-date a 2:1 split AND SELL 5@120.
      // Split first -> 20@50; SELL 5 post-split sh -> realised 5*120-5*50=350,
      // 15 sh left @ 50. (Design §6.1 same-day ordering.)
      const txns = [
        makeTxn({
          id: 't1',
          type: 'BUY',
          quantity: D(10),
          price: D(100),
          date: new Date('2026-01-02T00:00:00.000Z'),
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
        makeTxn({
          id: 't2',
          type: 'SELL',
          quantity: D(5),
          price: D(120),
          date: new Date('2026-06-01T00:00:00.000Z'),
          createdAt: new Date('2026-06-01T15:00:00.000Z'),
        }),
      ];
      const splits = [
        makeSplit({ ratio: D(2), exDate: new Date('2026-06-01') }),
      ];
      const tx = makeTx(makePosition(), txns, splits);

      await recomputePositionDenormalized(tx, 'pos-1');

      const data = dataOf(tx);
      expect((data.currentQuantity as Prisma.Decimal).toString()).toBe('15');
      expect((data.averageEntryPrice as Prisma.Decimal).toString()).toBe('50');
      expect((data.realisedPnl as Prisma.Decimal).toString()).toBe('350');
      // Lifetime aggregates: mergeEvents orders the split BEFORE the same-day
      // sell, so the position is still held at the split → openQty scales
      // (10→20), giving a split-adjusted avg entry of 50; the sell is the lone
      // closing leg at its post-split price 120.
      expect((data.lifetimeAvgEntryPrice as Prisma.Decimal).toString()).toBe(
        '50',
      );
      expect((data.lifetimeAvgExitPrice as Prisma.Decimal).toString()).toBe(
        '120',
      );
      expect((data.openedQuantity as Prisma.Decimal).toString()).toBe('20');
    });

    it('only queries corporate_actions for STOCK; CRYPTO skips splits', async () => {
      const tx = makeTx(
        makePosition({ assetType: 'CRYPTO', cryptoAssetId: 'btc' }),
        [],
      );

      await recomputePositionDenormalized(tx, 'pos-1');

      const caMock = (
        tx as unknown as { corporateAction: { findMany: jest.Mock } }
      ).corporateAction.findMany;
      expect(caMock).not.toHaveBeenCalled();
    });

    it('matches corporate_actions on canonicalSymbol ?? ticker', async () => {
      const tx = makeTx(
        makePosition({ ticker: 'TSMC', canonicalSymbol: '2330.TW' }),
        [],
      );

      await recomputePositionDenormalized(tx, 'pos-1');

      const caWhere = (
        (tx as unknown as { corporateAction: { findMany: jest.Mock } })
          .corporateAction.findMany.mock.calls as [
          { where: Record<string, unknown> },
        ][]
      )[0][0].where;
      expect(caWhere).toMatchObject({ ticker: '2330.TW', type: 'SPLIT' });
    });
  });
});
