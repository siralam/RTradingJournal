import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TransactionsService } from './transactions.service';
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
  },
} as unknown as PrismaService & {
  transaction: { count: jest.Mock; findMany: jest.Mock };
  position: { findUnique: jest.Mock };
};

const mockPortfolio = {
  getDefaultPortfolioId: jest.fn().mockResolvedValue('portfolio-1'),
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
        quantity: { toString: () => '10' },
        price: { toString: () => '150.5' },
        fees: { toString: () => '1.99' },
        amount: { toString: () => '1506.99' },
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
});
