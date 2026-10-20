import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { asDbDecimal } from '../../test/support/db-decimal';
import type { PortfolioService } from '../portfolio/portfolio.service';
import type { PrismaService } from '../prisma/prisma.service';
import {
  ExportService,
  type TransactionsExportFilters,
} from './export.service';

const created = new Date('2026-01-01T00:00:00.000Z');

function txn(over: Record<string, unknown>) {
  return {
    id: 't1',
    portfolioId: 'p1',
    positionId: 'pos1',
    type: 'BUY',
    ticker: 'AAPL',
    assetType: 'STOCK',
    date: new Date('2026-02-03T04:05:06.000Z'),
    quantity: asDbDecimal('10'),
    price: asDbDecimal('150.5'),
    fees: asDbDecimal('1'),
    amount: asDbDecimal('0'),
    remarks: null,
    tags: [],
    deletedAt: null,
    createdAt: created,
    updatedAt: created,
    ...over,
  };
}

function setup(timezone = 'UTC') {
  const prisma = {
    userSettings: { findUnique: jest.fn().mockResolvedValue({ timezone }) },
    tag: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'tag-a', name: 'Long term' },
        { id: 'tag-b', name: '科技' },
      ]),
    },
    transaction: { findMany: jest.fn().mockResolvedValue([]) },
    position: {
      findMany: jest.fn().mockResolvedValue([{ id: 'pos1', currency: 'USD' }]),
    },
    cashflow: { findMany: jest.fn().mockResolvedValue([]) },
    fXConversion: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const portfolio = {
    getDefaultPortfolioId: jest.fn().mockResolvedValue('p1'),
  };
  const service = new ExportService(
    prisma as unknown as PrismaService,
    portfolio as unknown as PortfolioService,
  );
  return { prisma, portfolio, service };
}

const q = (
  over: Partial<TransactionsExportFilters>,
): TransactionsExportFilters => ({
  types: ['transactions'],
  from: null,
  to: null,
  ...over,
});

describe('ExportService.exportTransactions', () => {
  it('reads only the user portfolio, without deleted rows, oldest first', async () => {
    const { prisma, service } = setup();
    await service.exportTransactions('u1', q({}));
    const [args] = prisma.transaction.findMany.mock.calls[0] as [
      Prisma.TransactionFindManyArgs,
    ];
    expect(args.where).toEqual({ portfolioId: 'p1', deletedAt: null });
    expect(args.orderBy).toEqual([
      { date: 'asc' },
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
    expect(prisma.tag.findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', deletedAt: null },
      select: { id: true, name: true },
    });
  });

  it('reads `from` / `to` as whole days in the journal timezone', async () => {
    const { prisma, service } = setup('Asia/Hong_Kong');
    await service.exportTransactions(
      'u1',
      q({ from: '2026-01-01', to: '2026-01-31' }),
    );
    const [args] = prisma.transaction.findMany.mock.calls[0] as [
      Prisma.TransactionFindManyArgs,
    ];
    // Hong Kong is UTC+8: its 1 Jan starts at 31 Dec 16:00 UTC, and the day
    // after `to` (1 Feb) is the exclusive end.
    expect(args.where?.date).toEqual({
      gte: new Date('2025-12-31T16:00:00.000Z'),
      lt: new Date('2026-01-31T16:00:00.000Z'),
    });
  });

  it('uses the right UTC offset on each side of a DST change', async () => {
    const { prisma, service } = setup('America/New_York');
    await service.exportTransactions(
      'u1',
      q({ from: '2026-03-01', to: '2026-03-08' }),
    );
    const [args] = prisma.transaction.findMany.mock.calls[0] as [
      Prisma.TransactionFindManyArgs,
    ];
    // 1 Mar is still EST (UTC−5); 9 Mar is EDT (UTC−4).
    expect(args.where?.date).toEqual({
      gte: new Date('2026-03-01T05:00:00.000Z'),
      lt: new Date('2026-03-09T04:00:00.000Z'),
    });
  });

  it.each([
    [{ from: '2026-02-30' }],
    [{ to: '01/02/2026' }],
    [{ from: '2026-02-02', to: '2026-02-01' }],
    // Date.UTC would read year 50 as 1950.
    [{ from: '0050-01-01' }],
    // The day after it would be year 10000, which no date string can hold.
    [{ to: '9999-12-31' }],
  ])('rejects bad dates %j', async (dates) => {
    const { service } = setup();
    await expect(
      service.exportTransactions('u1', q(dates)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts the last allowed day', async () => {
    const { service } = setup();
    await expect(
      service.exportTransactions('u1', q({ to: '9999-12-30' })),
    ).resolves.toHaveProperty('to', '9999-12-30');
  });

  it('fails loudly when a transaction has no position', async () => {
    const { prisma, service } = setup();
    prisma.transaction.findMany.mockResolvedValue([
      txn({ positionId: 'gone' }),
    ]);
    await expect(service.exportTransactions('u1', q({}))).rejects.toThrow(
      'no position gone',
    );
  });

  it('gives each transaction type only the fields it uses', async () => {
    const { prisma, service } = setup();
    prisma.transaction.findMany.mockResolvedValue([
      txn({ id: 'buy', amount: asDbDecimal('1505') }),
      txn({
        id: 'div',
        type: 'DIVIDEND',
        quantity: asDbDecimal('0'),
        price: asDbDecimal('0'),
        amount: asDbDecimal('12.34'),
      }),
    ]);
    const res = await service.exportTransactions('u1', q({}));
    expect(res.transactions?.[0]).toMatchObject({
      transactionType: 'BUY',
      quantity: '10',
      price: '150.5',
      amount: null,
      currency: 'USD',
    });
    expect(res.transactions?.[1]).toMatchObject({
      transactionType: 'DIVIDEND',
      quantity: null,
      price: null,
      amount: '12.34',
    });
  });

  it('writes tiny values in plain digits', async () => {
    const { prisma, service } = setup();
    prisma.transaction.findMany.mockResolvedValue([
      txn({ quantity: asDbDecimal('0.00000001') }),
    ]);
    const res = await service.exportTransactions('u1', q({}));
    expect(res.transactions?.[0].quantity).toBe('0.00000001');
  });

  it('shows tag names and leaves out tags that were deleted', async () => {
    const { prisma, service } = setup();
    prisma.transaction.findMany.mockResolvedValue([
      txn({ tags: ['tag-b', 'deleted-tag', 'tag-a'] }),
    ]);
    const res = await service.exportTransactions('u1', q({}));
    expect(res.transactions?.[0].tags).toEqual(['科技', 'Long term']);
  });

  it('returns only the kinds that were asked for', async () => {
    const { prisma, service } = setup();
    const res = await service.exportTransactions(
      'u1',
      q({ types: ['cashflows'] }),
    );
    expect(Object.keys(res).sort()).toEqual([
      'cashflows',
      'from',
      'timezone',
      'to',
    ]);
    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    expect(prisma.fXConversion.findMany).not.toHaveBeenCalled();
  });

  it('maps cashflows and FX conversions', async () => {
    const { prisma, service } = setup();
    prisma.cashflow.findMany.mockResolvedValue([
      {
        id: 'c1',
        type: 'DEPOSIT',
        date: new Date('2026-01-02T00:00:00.000Z'),
        currency: 'HKD',
        amount: asDbDecimal('1000'),
        remarks: 'salary',
        tags: ['tag-a'],
      },
    ]);
    prisma.fXConversion.findMany.mockResolvedValue([
      {
        id: 'f1',
        date: new Date('2026-01-03T00:00:00.000Z'),
        fromCurrency: 'HKD',
        fromAmount: asDbDecimal('780'),
        toCurrency: 'USD',
        toAmount: asDbDecimal('100'),
        transactionCost: asDbDecimal('0'),
        transactionCostCurrency: 'HKD',
        remarks: null,
        tags: [],
      },
    ]);
    const res = await service.exportTransactions(
      'u1',
      q({ types: ['cashflows', 'fxConversions'] }),
    );
    expect(res.cashflows).toEqual([
      {
        id: 'c1',
        date: '2026-01-02T00:00:00.000Z',
        cashflowType: 'DEPOSIT',
        amount: '1000',
        currency: 'HKD',
        remarks: 'salary',
        tags: ['Long term'],
      },
    ]);
    // A real zero fee stays "0": it is a known value, not a gap.
    expect(res.fxConversions?.[0]).toMatchObject({
      fromAmount: '780',
      toAmount: '100',
      fee: '0',
      feeCurrency: 'HKD',
    });
  });

  it.each([[[]], [['transactions', 'transactions']], [['positions']]])(
    'checks `types` itself, for callers that skip the HTTP pipe: %j',
    async (types) => {
      const { service } = setup();
      await expect(
        service.exportTransactions(
          'u1',
          q({ types: types as TransactionsExportFilters['types'] }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});

describe('ExportService.exportTransactionsCsv', () => {
  it('needs merge=true for more than one kind, since one response is one file', async () => {
    const { service } = setup();
    await expect(
      service.exportTransactionsCsv(
        'u1',
        q({ types: ['transactions', 'cashflows'] }),
        false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.exportTransactionsCsv(
        'u1',
        q({ types: ['transactions', 'cashflows'] }),
        true,
      ),
    ).resolves.toHaveProperty('body');
  });
});
