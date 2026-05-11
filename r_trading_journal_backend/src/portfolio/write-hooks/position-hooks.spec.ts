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

function makeTx(position: ReturnType<typeof makePosition>, txns: unknown[]) {
  return {
    position: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(position),
      update: jest.fn().mockResolvedValue({}),
    },
    transaction: {
      findMany: jest.fn().mockResolvedValue(txns),
    },
  } as unknown as Prisma.TransactionClient & {
    position: { update: jest.Mock };
    transaction: { findMany: jest.Mock };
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
});
