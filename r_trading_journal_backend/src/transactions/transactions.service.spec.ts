import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionsService } from './transactions.service';
import { asDbDecimal } from '../../test/support/db-decimal';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';

/**
 * Regression coverage for the search filter on `findAll`. After enumising
 * `Transaction.type`, substring matching on `type` was no longer possible —
 * the OR clause now includes a `type` equality filter ONLY when the
 * search term (case-insensitive) is exactly an enum member.
 */
const mockPrisma = {
  transaction: {
    count: jest.fn(),
    findMany: jest.fn(),
  },
  position: {
    findUnique: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  // Name-search resolves matching asset masters first; default to no hits.
  stockAsset: { findMany: jest.fn().mockResolvedValue([]) },
  cryptoAsset: { findMany: jest.fn().mockResolvedValue([]) },
} as unknown as PrismaService & {
  transaction: { count: jest.Mock; findMany: jest.Mock };
  position: { findUnique: jest.Mock; findMany: jest.Mock };
  stockAsset: { findMany: jest.Mock };
  cryptoAsset: { findMany: jest.Mock };
};

const mockPortfolio = {
  getDefaultPortfolioId: jest.fn().mockResolvedValue('portfolio-1'),
  resolveAssetNamesByPosition: jest
    .fn()
    .mockResolvedValue(new Map<string, string | null>()),
};

// Only the fields returned by the `select` in findByPositionId.
const basePosition = {
  portfolioId: 'portfolio-1',
  deletedAt: null,
};

describe('TransactionsService — findByPositionId', () => {
  let service: TransactionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.position.findUnique.mockResolvedValue(basePosition);
    mockPrisma.transaction.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<TransactionsService>(TransactionsService);
  });

  it('queries with positionId filter (no redundant portfolioId) and correct sort order', async () => {
    await service.findByPositionId('user-1', 'position-1');

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    const args = calls[0][0];
    expect(args.where).toEqual({
      positionId: 'position-1',
      deletedAt: null,
    });
    expect(args.orderBy).toEqual([{ date: 'desc' }, { createdAt: 'desc' }]);
  });

  it('returns serialized transactions (Decimal fields become strings, dates become ISO)', async () => {
    const now = new Date('2026-05-15T10:00:00.000Z');
    const txDate = new Date('2026-04-01T00:00:00.000Z');
    mockPrisma.transaction.findMany.mockResolvedValue([
      {
        id: 'txn-1',
        portfolioId: 'portfolio-1',
        positionId: 'position-1',
        type: 'BUY',
        ticker: 'AAPL',
        assetType: 'STOCK',
        date: txDate,
        quantity: asDbDecimal('10'),
        price: asDbDecimal('150.5'),
        fees: asDbDecimal('1.99'),
        amount: asDbDecimal('1506.99'),
        remarks: null,
        tags: ['tech'],
        createdAt: now,
        deletedAt: null,
      },
    ]);

    const result = await service.findByPositionId('user-1', 'position-1');

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('txn-1');
    expect(result[0].quantity).toBe('10');
    expect(result[0].price).toBe('150.5');
    expect(result[0].fees).toBe('1.99');
    expect(result[0].amount).toBe('1506.99');
    expect(result[0].date).toBe(txDate.toISOString());
    expect(result[0].createdAt).toBe(now.toISOString());
    expect(result[0].tags).toEqual(['tech']);
  });

  it('sends a tiny Decimal in plain digits, never exponent notation', async () => {
    // 1 satoshi. decimal.js toString() would give "1e-8", which the web's
    // parser rejects, so the user would see "--" instead of the amount.
    mockPrisma.transaction.findMany.mockResolvedValue([
      {
        id: 'txn-1',
        portfolioId: 'portfolio-1',
        positionId: 'position-1',
        type: 'BUY',
        ticker: 'BTC',
        assetType: 'CRYPTO',
        date: new Date('2026-04-01T00:00:00.000Z'),
        quantity: asDbDecimal('0.00000001'),
        price: asDbDecimal('0.00000005'),
        fees: asDbDecimal('0'),
        amount: asDbDecimal('-0.0000000000000005'),
        remarks: null,
        tags: [],
        createdAt: new Date('2026-05-15T10:00:00.000Z'),
        deletedAt: null,
      },
    ]);

    const [dto] = await service.findByPositionId('user-1', 'position-1');

    expect(dto.quantity).toBe('0.00000001');
    expect(dto.price).toBe('0.00000005');
    expect(dto.fees).toBe('0');
    expect(dto.amount).toBe('-0.0000000000000005');
  });

  it('throws NotFoundException when position does not exist', async () => {
    mockPrisma.position.findUnique.mockResolvedValue(null);
    await expect(
      service.findByPositionId('user-1', 'missing-position'),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when position belongs to a different portfolio', async () => {
    mockPrisma.position.findUnique.mockResolvedValue({
      portfolioId: 'other-portfolio',
      deletedAt: null,
    });
    await expect(
      service.findByPositionId('user-1', 'position-1'),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws NotFoundException when position is soft-deleted', async () => {
    mockPrisma.position.findUnique.mockResolvedValue({
      portfolioId: 'portfolio-1',
      deletedAt: new Date(),
    });
    await expect(
      service.findByPositionId('user-1', 'position-1'),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('TransactionsService — search filter', () => {
  let service: TransactionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.transaction.count.mockResolvedValue(0);
    mockPrisma.transaction.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<TransactionsService>(TransactionsService);
  });

  it('matches `type` exactly when search is an enum member (case-insensitive)', async () => {
    await service.findAll('user-1', 1, 50, 'buy');

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    const where = calls[0][0].where!;
    expect(where.OR).toEqual(expect.arrayContaining([{ type: 'BUY' }]));
  });

  it('omits the `type` clause when search is not a full enum value (no substring match)', async () => {
    await service.findAll('user-1', 1, 50, 'bu');

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    const orClauses = calls[0][0].where?.OR ?? [];
    const orArr = Array.isArray(orClauses) ? orClauses : [orClauses];
    expect(orArr.some((c) => 'type' in c)).toBe(false);
  });

  it('folds an asset-name match into the OR as `positionId IN (...)`, tenant-scoped', async () => {
    // "apple" matches a StockAsset name → its canonicalSymbol → the positions
    // holding it → their ids are OR-ed into the transaction filter.
    mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
      { canonicalSymbol: 'AAPL' },
    ]);
    mockPrisma.cryptoAsset.findMany.mockResolvedValueOnce([]);
    mockPrisma.position.findMany.mockResolvedValueOnce([{ id: 'pos-1' }]);

    await service.findAll('user-1', 1, 50, 'apple');

    const txnCalls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    const orClauses = txnCalls[0][0].where?.OR ?? [];
    const orArr = Array.isArray(orClauses) ? orClauses : [orClauses];
    expect(orArr).toEqual(
      expect.arrayContaining([{ positionId: { in: ['pos-1'] } }]),
    );

    // The name→position lookup must be scoped to the caller's portfolio.
    const posCalls = mockPrisma.position.findMany.mock.calls as [
      Prisma.PositionFindManyArgs,
    ][];
    expect(posCalls[0][0].where).toEqual(
      expect.objectContaining({ portfolioId: 'portfolio-1' }),
    );
  });
});

describe('TransactionsService — filter / date range / sort', () => {
  let service: TransactionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.transaction.count.mockResolvedValue(0);
    mockPrisma.transaction.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransactionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<TransactionsService>(TransactionsService);
  });

  it('translates the type filter to a Prisma enum equality', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'sell');

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    expect(calls[0][0].where?.type).toBe('SELL');
  });

  it('does not restrict type when filter is "all"', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'all');

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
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
      'asc',
      '2026-01-01T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
    );

    const calls = mockPrisma.transaction.findMany.mock.calls as [
      Prisma.TransactionFindManyArgs,
    ][];
    const args = calls[0][0];
    expect(args.where?.date).toEqual({
      gte: new Date('2026-01-01T00:00:00.000Z'),
      lt: new Date('2026-02-01T00:00:00.000Z'),
    });
    // sortDir flows to both keys so an ascending sort fully reverses.
    expect(args.orderBy).toEqual([{ date: 'asc' }, { createdAt: 'asc' }]);
  });

  it('populates currency + assetName from the page positions', async () => {
    const now = new Date('2026-05-15T10:00:00.000Z');
    mockPrisma.transaction.count.mockResolvedValue(1);
    mockPrisma.transaction.findMany.mockResolvedValue([
      {
        id: 'txn-1',
        portfolioId: 'portfolio-1',
        positionId: 'position-1',
        type: 'BUY',
        ticker: 'AAPL',
        assetType: 'STOCK',
        date: now,
        quantity: asDbDecimal('10'),
        price: asDbDecimal('150.5'),
        fees: asDbDecimal('1.99'),
        amount: asDbDecimal('1506.99'),
        remarks: null,
        tags: [],
        createdAt: now,
        deletedAt: null,
      },
    ]);
    mockPrisma.position.findMany.mockResolvedValue([
      {
        id: 'position-1',
        currency: 'USD',
        assetType: 'STOCK',
        ticker: 'AAPL',
        canonicalSymbol: 'AAPL',
        cryptoAssetId: null,
      },
    ]);
    mockPortfolio.resolveAssetNamesByPosition.mockResolvedValue(
      new Map([['position-1', 'Apple Inc.']]),
    );

    const result = await service.findAll('user-1', 1, 50);

    expect(result.data).toHaveLength(1);
    expect(result.data[0].currency).toBe('USD');
    expect(result.data[0].assetName).toBe('Apple Inc.');
  });
});
