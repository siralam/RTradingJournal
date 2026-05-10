import { Test, TestingModule } from '@nestjs/testing';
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
} as unknown as PrismaService & {
  transaction: { count: jest.Mock; findMany: jest.Mock };
};

const mockPortfolio = {
  getDefaultPortfolioId: jest.fn().mockResolvedValue('portfolio-1'),
};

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
