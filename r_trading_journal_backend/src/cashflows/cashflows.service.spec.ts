import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { CashflowsService } from './cashflows.service';
import { UpdateCashflowDto } from './dto/update-cashflow.dto';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Decimal } from '../common/decimal';

/**
 * Regression coverage for the reverse-then-apply update path. The single
 * non-obvious case the design has to get right: when a user changes a
 * cashflow's *currency* on update, the old row's effect must be reversed
 * from the OLD currency Balance row, and the new row's effect applied to
 * the NEW currency Balance row. This test pins that behaviour.
 */

const D = (s: string | number) => new Decimal(s);

const tx = {
  cashflow: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    count: jest.fn(),
  },
  balance: {
    update: jest.fn(),
  },
  // NAV snapshot eviction runs inside the same mutation tx.
  navSnapshot: { deleteMany: jest.fn() },
  $executeRaw: jest.fn(),
};

const mockPrisma = {
  ...tx,
  $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  ),
};

const mockPortfolio = {
  getDefaultPortfolioId: jest.fn().mockResolvedValue('portfolio-1'),
};

describe('CashflowsService — reverse-then-apply', () => {
  let service: CashflowsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<CashflowsService>(CashflowsService);
  });

  it('reverses the OLD currency Balance and applies the NEW currency Balance when currency changes on update', async () => {
    // Existing: USD 100 DEPOSIT  → Balance(USD) was credited +100.
    // Update to: HKD 800 DEPOSIT → reverse USD +100 (i.e. -100 to USD)
    //                              apply HKD +800 (i.e. +800 to HKD)
    const existing = {
      id: 'cf-1',
      portfolioId: 'portfolio-1',
      type: 'DEPOSIT',
      date: new Date('2026-01-15T00:00:00.000Z'),
      currency: 'USD',
      amount: D(100),
      remarks: null,
      tags: [],
      recurringCashflowId: null,
      deletedAt: null,
      createdAt: new Date('2026-01-15T00:00:00.000Z'),
    };
    const next = { ...existing, currency: 'HKD', amount: D(800) };

    tx.cashflow.findUnique.mockResolvedValue(existing);
    tx.cashflow.update.mockResolvedValue(next);
    tx.balance.update.mockResolvedValue({});

    await service.update('cf-1', 'user-1', { currency: 'HKD', amount: '800' });

    // Two balance.update calls: one for the reverse on USD, one for the apply on HKD.
    expect(tx.balance.update).toHaveBeenCalledTimes(2);
    const calls = tx.balance.update.mock.calls as [
      {
        where: {
          portfolioId_currency: { portfolioId: string; currency: string };
        };
        data: { amount: { increment: Decimal } };
      },
    ][];

    const [first, second] = calls;
    expect(first[0].where.portfolioId_currency).toEqual({
      portfolioId: 'portfolio-1',
      currency: 'USD',
    });
    expect(first[0].data.amount.increment.toString()).toBe('-100');

    expect(second[0].where.portfolioId_currency).toEqual({
      portfolioId: 'portfolio-1',
      currency: 'HKD',
    });
    expect(second[0].data.amount.increment.toString()).toBe('800');

    // NAV snapshot eviction fires inside the same tx, from the cashflow's date
    // (here old == new date → min is unchanged).
    const evictCall = (
      tx.navSnapshot.deleteMany.mock.calls as [
        { where: { portfolioId: string; date: { gte: Date } } },
      ][]
    )[0][0];
    expect(evictCall.where.portfolioId).toBe('portfolio-1');
    expect(evictCall.where.date.gte).toEqual(
      new Date('2026-01-15T00:00:00.000Z'),
    );
  });

  it('reverses the type-flip case correctly (DEPOSIT → WITHDRAWAL)', async () => {
    // Existing: USD 100 DEPOSIT → +100 USD on Balance.
    // Update to: USD 100 WITHDRAWAL → reverse +100, apply -100 → net -200.
    const existing = {
      id: 'cf-1',
      portfolioId: 'portfolio-1',
      type: 'DEPOSIT',
      date: new Date('2026-01-15T00:00:00.000Z'),
      currency: 'USD',
      amount: D(100),
      remarks: null,
      tags: [],
      recurringCashflowId: null,
      deletedAt: null,
      createdAt: new Date('2026-01-15T00:00:00.000Z'),
    };
    const next = { ...existing, type: 'WITHDRAWAL' };

    tx.cashflow.findUnique.mockResolvedValue(existing);
    tx.cashflow.update.mockResolvedValue(next);
    tx.balance.update.mockResolvedValue({});

    await service.update('cf-1', 'user-1', { type: 'WITHDRAWAL' });

    const calls = tx.balance.update.mock.calls as [
      {
        where: {
          portfolioId_currency: { portfolioId: string; currency: string };
        };
        data: { amount: { increment: Decimal } };
      },
    ][];
    const totalDelta = calls.reduce(
      (sum, [arg]) => sum.plus(arg.data.amount.increment),
      new Decimal(0),
    );
    expect(totalDelta.toString()).toBe('-200');
  });

  it('throws NotFoundException for archived rows (cannot resurrect)', async () => {
    tx.cashflow.findUnique.mockResolvedValue({
      id: 'cf-1',
      portfolioId: 'portfolio-1',
      type: 'DEPOSIT',
      currency: 'USD',
      amount: D(100),
      deletedAt: new Date('2026-02-01T00:00:00.000Z'),
    });

    await expect(
      service.update('cf-1', 'user-1', { amount: '200' }),
    ).rejects.toThrow(/not found/i);
    expect(tx.cashflow.update).not.toHaveBeenCalled();
    expect(tx.balance.update).not.toHaveBeenCalled();
  });

  it('throws NotFoundException for cross-portfolio access (security-through-obscurity)', async () => {
    tx.cashflow.findUnique.mockResolvedValue({
      id: 'cf-1',
      portfolioId: 'portfolio-OTHER',
      type: 'DEPOSIT',
      currency: 'USD',
      amount: D(100),
      deletedAt: null,
    });

    await expect(
      service.update('cf-1', 'user-1', { amount: '200' }),
    ).rejects.toThrow(/not found/i);
    expect(tx.cashflow.update).not.toHaveBeenCalled();
    expect(tx.balance.update).not.toHaveBeenCalled();
  });
});

/**
 * Regression coverage for the search filter on `findAll`. After enumising
 * `Cashflow.type`, substring matching on `type` was no longer possible —
 * the OR clause now includes a `type` equality filter ONLY when the
 * search term (case-insensitive) is exactly an enum member.
 */
describe('CashflowsService — search filter', () => {
  let service: CashflowsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.cashflow.count = jest.fn().mockResolvedValue(0);
    mockPrisma.cashflow.findMany = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<CashflowsService>(CashflowsService);
  });

  it('matches `type` exactly when search is an enum member (case-insensitive)', async () => {
    await service.findAll('user-1', 1, 50, 'deposit');

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    const where = calls[0][0].where!;
    expect(where.OR).toEqual(expect.arrayContaining([{ type: 'DEPOSIT' }]));
  });

  it('omits the `type` clause when search is not a full enum value (no substring match)', async () => {
    await service.findAll('user-1', 1, 50, 'depo');

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    const orClauses = calls[0][0].where?.OR ?? [];
    const orArr = Array.isArray(orClauses) ? orClauses : [orClauses];
    expect(orArr.some((c) => 'type' in c)).toBe(false);
  });
});

/**
 * Regression coverage for the server-side type filter, date range, and sort
 * direction added to `findAll` (mirrors the transactions list contract).
 */
describe('CashflowsService — filter / sort / date range', () => {
  let service: CashflowsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.cashflow.count = jest.fn().mockResolvedValue(0);
    mockPrisma.cashflow.findMany = jest.fn().mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<CashflowsService>(CashflowsService);
  });

  it('maps the `withdrawal` filter to a top-level type equality on the enum', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'withdrawal');

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    expect(calls[0][0].where?.type).toBe('WITHDRAWAL');
  });

  it('applies no type restriction for the `all` filter', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'all');

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    expect(calls[0][0].where?.type).toBeUndefined();
  });

  it('applies a half-open [dateFrom, dateTo) range on `date`', async () => {
    await service.findAll(
      'user-1',
      1,
      50,
      undefined,
      'all',
      'date',
      'desc',
      '2026-01-01T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
    );

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    const dateFilter = calls[0][0].where?.date as Prisma.DateTimeFilter;
    expect((dateFilter.gte as Date).toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect((dateFilter.lt as Date).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('sorts ascending (date then createdAt) when sortDir=asc', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'all', 'date', 'asc');

    const calls = mockPrisma.cashflow.findMany.mock.calls as [
      Prisma.CashflowFindManyArgs,
    ][];
    expect(calls[0][0].orderBy).toEqual([
      { date: 'asc' },
      { createdAt: 'asc' },
    ]);
  });
});

/**
 * The recurring-template linkage is generator-internal: the public API must
 * never be able to set `recurringCashflowId` (a forged link would corrupt the
 * template's AFTER_COUNT quota and fake scheduler provenance). The DTOs no
 * longer expose the field (forbidNonWhitelisted → 400); these tests pin the
 * service-level defence in depth behind that.
 */
describe('CashflowsService — recurring linkage is server-controlled', () => {
  let service: CashflowsService;

  const row = {
    id: 'cf-1',
    portfolioId: 'portfolio-1',
    type: 'DEPOSIT',
    date: new Date('2026-01-15T00:00:00.000Z'),
    currency: 'USD',
    amount: D(100),
    remarks: null,
    tags: [],
    recurringCashflowId: null,
    deletedAt: null,
    createdAt: new Date('2026-01-15T00:00:00.000Z'),
    updatedAt: new Date('2026-01-15T00:00:00.000Z'),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    tx.balance.update.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<CashflowsService>(CashflowsService);
  });

  it('create always writes recurringCashflowId: null', async () => {
    tx.cashflow.create.mockResolvedValue(row);

    await service.create('user-1', {
      type: 'DEPOSIT',
      date: '2026-01-15T00:00:00.000Z',
      currency: 'USD',
      amount: '100',
      tags: [],
    });

    const args = (
      tx.cashflow.create.mock.calls as [Prisma.CashflowCreateArgs][]
    )[0][0];
    expect(args.data.recurringCashflowId).toBeNull();
  });

  it('update never touches recurringCashflowId, even for a forged payload that bypassed DTO validation', async () => {
    tx.cashflow.findUnique.mockResolvedValue(row);
    tx.cashflow.update.mockResolvedValue(row);

    await service.update('cf-1', 'user-1', {
      amount: '200',
      recurringCashflowId: 'rc-forged',
    } as UpdateCashflowDto);

    const args = (
      tx.cashflow.update.mock.calls as [Prisma.CashflowUpdateArgs][]
    )[0][0];
    expect(args.data).not.toHaveProperty('recurringCashflowId');
  });
});
