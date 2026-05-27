import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RecurringFXConversion } from '@prisma/client';
import { RecurringFxConversionsService } from './recurring-fx-conversions.service';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';

/**
 * The TZ-aware code paths in this service mirror RecurringCashflowsService
 * but the implementations are independent copies. This spec mainly
 * covers the TZ wiring so a regression in either copy is caught.
 */

const tx = {
  recurringFXConversion: {
    findMany: jest.fn(),
    update: jest.fn(),
  },
  fXConversion: {
    createMany: jest.fn(),
    count: jest.fn(),
  },
  balance: {
    update: jest.fn(),
  },
  userSettings: {
    findUnique: jest.fn(),
  },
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

function makeRfc(
  overrides: Partial<RecurringFXConversion> = {},
): RecurringFXConversion {
  return {
    id: 'rfc-1',
    portfolioId: 'portfolio-1',
    fromCurrency: 'USD',
    fromAmount: new Prisma.Decimal(100),
    toCurrency: 'HKD',
    toAmount: new Prisma.Decimal(780),
    transactionCostCurrency: 'USD',
    transactionCost: new Prisma.Decimal(0),
    remarks: null,
    tags: [],
    frequency: 'MONTHLY',
    interval: 1,
    startDate: new Date('2026-02-15T09:00:00.000Z'),
    endType: 'NEVER',
    endCount: null,
    endDate: null,
    isActive: true,
    lastGeneratedDate: new Date('2026-02-15T09:00:00.000Z'),
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('RecurringFxConversionsService — timezone-aware occurrence advancement', () => {
  let service: RecurringFxConversionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    tx.fXConversion.createMany.mockResolvedValue({ count: 0 });
    tx.fXConversion.count.mockResolvedValue(0);
    tx.recurringFXConversion.update.mockResolvedValue({});
    tx.balance.update.mockResolvedValue({});
    tx.userSettings.findUnique.mockResolvedValue({ timezone: 'UTC' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecurringFxConversionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<RecurringFxConversionsService>(
      RecurringFxConversionsService,
    );
  });

  it('uses the user timezone for monthly advance across Europe/London DST', async () => {
    // User in Europe/London. Monthly from Feb 15 09:00 GMT to Apr 30:
    //   Mar 15 09:00 GMT = UTC 09:00 (pre-DST)
    //   Apr 15 09:00 BST = UTC 08:00 (DST in effect, started Mar 29)
    tx.userSettings.findUnique.mockResolvedValue({ timezone: 'Europe/London' });

    const rfc = makeRfc({
      frequency: 'MONTHLY',
      interval: 1,
      endType: 'NEVER',
      startDate: new Date('2026-02-15T09:00:00.000Z'),
      lastGeneratedDate: new Date('2026-02-15T09:00:00.000Z'),
    });
    tx.recurringFXConversion.findMany.mockResolvedValue([rfc]);

    jest.useFakeTimers({ now: new Date('2026-04-30T00:00:00.000Z') });
    await service.regenerate('user-1');
    jest.useRealTimers();

    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    expect(created.map((row) => (row.date as Date).toISOString())).toEqual([
      '2026-03-15T09:00:00.000Z',
      '2026-04-15T08:00:00.000Z',
    ]);
  });

  it('UTC timezone preserves the legacy month-clamp behaviour', async () => {
    tx.userSettings.findUnique.mockResolvedValue({ timezone: 'UTC' });
    const rfc = makeRfc({
      frequency: 'MONTHLY',
      interval: 1,
      endType: 'NEVER',
      startDate: new Date('2026-01-31T00:00:00.000Z'),
      lastGeneratedDate: new Date('2026-01-31T00:00:00.000Z'),
    });
    tx.recurringFXConversion.findMany.mockResolvedValue([rfc]);

    jest.useFakeTimers({ now: new Date('2026-04-15T00:00:00.000Z') });
    await service.regenerate('user-1');
    jest.useRealTimers();

    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    // Jan 31 + 1 → Feb 28 (non-leap) + 1 → Mar 28.
    expect(created.map((row) => (row.date as Date).toISOString())).toEqual([
      '2026-02-28T00:00:00.000Z',
      '2026-03-28T00:00:00.000Z',
    ]);
  });
});
