import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { asDbDecimal } from '../../test/support/db-decimal';
import { Decimal } from '../common/decimal';
import {
  NavHistoryService as NavHistoryServiceReal,
  type NavHistoryService,
} from '../portfolio/nav-history.service';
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
    {} as NavHistoryService,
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

  it("writes a stock's exchange-qualified symbol, else the ticker", async () => {
    const { prisma, service } = setup();
    prisma.position.findMany.mockResolvedValue([
      { id: 'pos1', currency: 'HKD', canonicalSymbol: '2828.HK' },
      { id: 'pos2', currency: 'USD', canonicalSymbol: null },
    ]);
    prisma.transaction.findMany.mockResolvedValue([
      txn({ ticker: '2828' }),
      txn({ id: 't2', positionId: 'pos2', ticker: 'BTC', assetType: 'CRYPTO' }),
    ]);
    const res = await service.exportTransactions('u1', q({}));
    expect(res.transactions?.map((t) => [t.symbol, t.currency])).toEqual([
      ['2828.HK', 'HKD'],
      ['BTC', 'USD'],
    ]);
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

describe('ExportService.exportPerformance', () => {
  const NOW = new Date('2026-10-20T08:00:00.000Z');
  beforeAll(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  function setupPerf(earliest: string | null = '2026-10-01') {
    const prisma = {
      portfolio: {
        findUnique: jest.fn().mockResolvedValue({ currency: 'USD' }),
      },
      userSettings: {
        findUnique: jest.fn().mockResolvedValue({
          preferredLanguage: 'zh-TW',
          timezone: 'Asia/Hong_Kong',
        }),
      },
    };
    const portfolio = {
      getDefaultPortfolioId: jest.fn().mockResolvedValue('p1'),
      getPortfolioMetrics: jest.fn().mockResolvedValue({
        // More digits than the wire carries: the export must use the
        // 20-decimal-place value the chart receives.
        nav: new Decimal('103.123456789012345678901234'),
        fxRatesStale: false,
        fxRatesAsOf: null,
      }),
    };
    const realRange = new NavHistoryServiceReal(
      {} as PrismaService,
    ).resolveRange.bind(new NavHistoryServiceReal({} as PrismaService));
    const navHistory = {
      earliestEventDay: jest.fn().mockResolvedValue(earliest),
      resolveRange: jest.fn(realRange),
      getNavHistory: jest.fn().mockResolvedValue([
        { date: '2026-09-30', nav: '0', pnl: '0' },
        { date: '2026-10-01', nav: '100', pnl: '0' },
        { date: '2026-10-20', nav: '100', pnl: '0' },
      ]),
    };
    const service = new ExportService(
      prisma as unknown as PrismaService,
      portfolio as unknown as PortfolioService,
      navHistory as unknown as NavHistoryService,
    );
    return { prisma, portfolio, navHistory, service };
  }

  it('starts the day before the first event when `from` is not given', async () => {
    const { navHistory, service } = setupPerf();
    const res = await service.exportPerformance('u1', { from: null, to: null });
    expect(navHistory.getNavHistory).toHaveBeenCalledWith(
      'p1',
      '2026-09-30',
      '2026-10-20',
    );
    expect(res).toMatchObject({
      currency: 'USD',
      timezone: 'UTC',
      method: 'TWRR',
      from: '2026-09-30',
      to: '2026-10-20',
      anchorDate: '2026-09-30',
    });
  });

  it('moves a `from` before inception up to it', async () => {
    const { navHistory, service } = setupPerf();
    await service.exportPerformance('u1', { from: '1990-01-01', to: null });
    const [, from] = navHistory.getNavHistory.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(from).toBe('2026-09-30');
  });

  it('keeps a later `from` as the starting point', async () => {
    const { navHistory, service } = setupPerf();
    await service.exportPerformance('u1', {
      from: '2026-10-05',
      to: '2026-10-10',
    });
    expect(navHistory.getNavHistory).toHaveBeenCalledWith(
      'p1',
      '2026-10-05',
      '2026-10-10',
    );
  });

  it("uses today's live NAV at wire precision, only when the window ends today", async () => {
    const { portfolio, service } = setupPerf();
    const res = await service.exportPerformance('u1', { from: null, to: null });
    const todayRow = res.data.at(-1);
    expect(todayRow).toMatchObject({
      date: '2026-10-20',
      nav: '103.1234567890123456789',
      dayComplete: false,
    });
    expect(res.today?.valuation).toBe('live');

    portfolio.getPortfolioMetrics.mockClear();
    await service.exportPerformance('u1', { from: null, to: '2026-10-19' });
    expect(portfolio.getPortfolioMetrics).not.toHaveBeenCalled();
  });

  it('keeps the stored today row when live prices are unavailable (503)', async () => {
    const { portfolio, service } = setupPerf();
    portfolio.getPortfolioMetrics.mockRejectedValue(
      new ServiceUnavailableException({ errorCode: 'PRICE_DATA_UNAVAILABLE' }),
    );
    const res = await service.exportPerformance('u1', { from: null, to: null });
    expect(res.data.at(-1)).toMatchObject({ nav: '100' });
    expect(res.today?.valuation).toBe('lastClose');
  });

  it('does not hide any other error from the live NAV', async () => {
    const { portfolio, service } = setupPerf();
    portfolio.getPortfolioMetrics.mockRejectedValue(new Error('bug'));
    await expect(
      service.exportPerformance('u1', { from: null, to: null }),
    ).rejects.toThrow('bug');
  });

  it('returns an empty export for a portfolio with no events', async () => {
    const { navHistory, service } = setupPerf(null);
    const res = await service.exportPerformance('u1', { from: null, to: null });
    expect(res.data).toEqual([]);
    expect(res.anchorDate).toBeNull();
    expect(navHistory.getNavHistory).not.toHaveBeenCalled();
  });

  it.each([
    [{ from: null, to: '2026-10-21' }],
    [{ from: '2026-10-10', to: '2026-10-05' }],
    [{ from: '2026-13-01', to: null }],
  ])('rejects bad dates %j', async (filters) => {
    const { service } = setupPerf();
    await expect(
      service.exportPerformance('u1', filters),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns an empty export for a window that ends before inception', async () => {
    const { navHistory, service } = setupPerf();
    const res = await service.exportPerformance('u1', {
      from: '2020-01-01',
      to: '2020-12-31',
    });
    expect(res).toMatchObject({ data: [], anchorDate: null, to: '2020-12-31' });
    expect(navHistory.getNavHistory).not.toHaveBeenCalled();
  });

  it('treats a very early `from` the same way with or without events', async () => {
    // More than 100 years would be "range too large"; the start is moved up
    // on every path, so neither request fails.
    for (const earliest of [null, '2026-10-01']) {
      const { service } = setupPerf(earliest);
      await expect(
        service.exportPerformance('u1', { from: '1900-01-01', to: null }),
      ).resolves.toHaveProperty('to', '2026-10-20');
    }
  });

  it('rejects bad dates for an empty portfolio too', async () => {
    const { service } = setupPerf(null);
    await expect(
      service.exportPerformance('u1', { from: null, to: '2026-10-21' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('writes the CSV in the user language, named by the journal-timezone day', async () => {
    const { service } = setupPerf();
    const file = await service.exportPerformanceCsv('u1', {
      from: null,
      to: null,
    });
    // 08:00 UTC on 20 Oct is 16:00 in Hong Kong, still 20 Oct.
    expect(file.filename).toBe(
      'r_trading_journal_performance_history_20261020.csv',
    );
    expect(file.body).toContain('今日尚未完結');
  });
});
