import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { FxConversionsService } from './fx-conversions.service';
import { UpdateFXConversionDto } from './dto/update-fx-conversion.dto';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Decimal } from '../common/decimal';

/**
 * Regression coverage for the server-side currency filter, search, date range,
 * and sort direction added to `findAll` (mirrors the cashflows list contract).
 * The one FX-specific subtlety: search and the currency filter are BOTH `OR`
 * conditions, so they must compose under a top-level `AND` (two `OR` keys
 * cannot share one Prisma object).
 */

const tx = {
  fXConversion: {
    count: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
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

type FindManyArgs = Prisma.FXConversionFindManyArgs;

describe('FxConversionsService — filter / search / sort / date range', () => {
  let service: FxConversionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.fXConversion.count.mockResolvedValue(0);
    mockPrisma.fXConversion.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FxConversionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<FxConversionsService>(FxConversionsService);
  });

  const whereOf = (): Prisma.FXConversionWhereInput => {
    const calls = mockPrisma.fXConversion.findMany.mock.calls as [
      FindManyArgs,
    ][];
    return calls[0][0].where!;
  };

  it('matches the currency filter on either leg (fromCurrency OR toCurrency)', async () => {
    await service.findAll('user-1', 1, 50, undefined, 'USD');

    const and = whereOf().AND as Prisma.FXConversionWhereInput[];
    expect(and).toEqual([
      { OR: [{ fromCurrency: 'USD' }, { toCurrency: 'USD' }] },
    ]);
  });

  it('composes search AND currency as two separate OR groups (no key collision)', async () => {
    await service.findAll('user-1', 1, 50, 'note', 'EUR');

    const and = whereOf().AND as Prisma.FXConversionWhereInput[];
    expect(and).toHaveLength(2);
    // currency group present
    expect(and).toEqual(
      expect.arrayContaining([
        { OR: [{ fromCurrency: 'EUR' }, { toCurrency: 'EUR' }] },
      ]),
    );
    // search group spans from/to/remarks
    const searchGroup = and.find(
      (c) =>
        Array.isArray(c.OR) &&
        c.OR.some((o) => 'remarks' in (o as Record<string, unknown>)),
    );
    expect(searchGroup).toBeDefined();
  });

  it('puts the search OR-group alone in AND when no currency is given', async () => {
    await service.findAll('user-1', 1, 50, 'note');

    const and = whereOf().AND as Prisma.FXConversionWhereInput[];
    expect(and).toHaveLength(1);
    expect(
      Array.isArray(and[0].OR) &&
        and[0].OR.some((o) => 'remarks' in (o as Record<string, unknown>)),
    ).toBe(true);
  });

  it('applies no AND clause when neither search nor currency is given', async () => {
    await service.findAll('user-1', 1, 50);
    expect(whereOf().AND).toBeUndefined();
  });

  it('always scopes the query to the portfolio and excludes soft-deleted rows', async () => {
    // Security-critical invariant: every read is tenant-scoped + deletedAt:null,
    // regardless of which optional filters are present.
    await service.findAll('user-1', 1, 50, 'note', 'USD');

    const where = whereOf();
    expect(where.portfolioId).toBe('portfolio-1');
    expect(where.deletedAt).toBeNull();
  });

  it('applies a half-open [dateFrom, dateTo) range on `date`', async () => {
    await service.findAll(
      'user-1',
      1,
      50,
      undefined,
      undefined,
      'date',
      'desc',
      '2026-01-01T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
    );

    const dateFilter = whereOf().date as Prisma.DateTimeFilter;
    expect((dateFilter.gte as Date).toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect((dateFilter.lt as Date).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('sorts ascending (date then createdAt) when sortDir=asc', async () => {
    await service.findAll('user-1', 1, 50, undefined, undefined, 'date', 'asc');

    const calls = mockPrisma.fXConversion.findMany.mock.calls as [
      FindManyArgs,
    ][];
    expect(calls[0][0].orderBy).toEqual([
      { date: 'asc' },
      { createdAt: 'asc' },
    ]);
  });

  it('defaults to date desc, createdAt desc when no sort is given', async () => {
    await service.findAll('user-1', 1, 50);

    const calls = mockPrisma.fXConversion.findMany.mock.calls as [
      FindManyArgs,
    ][];
    expect(calls[0][0].orderBy).toEqual([
      { date: 'desc' },
      { createdAt: 'desc' },
    ]);
  });
});

/**
 * The recurring-template linkage is generator-internal: the public API must
 * never be able to set `recurringFXConversionId` (a forged link would corrupt
 * the template's AFTER_COUNT quota and fake scheduler provenance). The DTOs no
 * longer expose the field (forbidNonWhitelisted → 400); these tests pin the
 * service-level defence in depth behind that.
 */
describe('FxConversionsService — recurring linkage is server-controlled', () => {
  let service: FxConversionsService;

  const row = {
    id: 'fx-1',
    portfolioId: 'portfolio-1',
    date: new Date('2026-01-15T00:00:00.000Z'),
    fromCurrency: 'USD',
    fromAmount: new Decimal(100),
    toCurrency: 'HKD',
    toAmount: new Decimal(780),
    transactionCostCurrency: 'USD',
    transactionCost: new Decimal(1),
    remarks: null,
    tags: [],
    recurringFXConversionId: null,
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
        FxConversionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<FxConversionsService>(FxConversionsService);
  });

  it('create always writes recurringFXConversionId: null', async () => {
    tx.fXConversion.create.mockResolvedValue(row);

    await service.create('user-1', {
      date: '2026-01-15T00:00:00.000Z',
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'HKD',
      toAmount: '780',
      transactionCostCurrency: 'USD',
      transactionCost: '1',
      tags: [],
    });

    const args = (
      tx.fXConversion.create.mock.calls as [Prisma.FXConversionCreateArgs][]
    )[0][0];
    expect(args.data.recurringFXConversionId).toBeNull();
  });

  it('update never touches recurringFXConversionId, even for a forged payload that bypassed DTO validation', async () => {
    tx.fXConversion.findUnique.mockResolvedValue(row);
    tx.fXConversion.update.mockResolvedValue(row);

    await service.update('fx-1', 'user-1', {
      fromAmount: '200',
      recurringFXConversionId: 'rfc-forged',
    } as UpdateFXConversionDto);

    const args = (
      tx.fXConversion.update.mock.calls as [Prisma.FXConversionUpdateArgs][]
    )[0][0];
    expect(args.data).not.toHaveProperty('recurringFXConversionId');
  });
});
