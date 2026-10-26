import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RecurringFXConversion } from '@prisma/client';
import { RecurringFxConversionsService } from './recurring-fx-conversions.service';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Decimal } from '../common/decimal';
import { asDbDecimal } from '../../test/support/db-decimal';

/**
 * The TZ-aware code paths in this service mirror RecurringCashflowsService
 * but the implementations are independent copies. This spec mainly
 * covers the TZ wiring so a regression in either copy is caught.
 */

const tx = {
  recurringFXConversion: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
  fXConversion: {
    createMany: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
  balance: {
    update: jest.fn(),
  },
  userSettings: {
    findUnique: jest.fn(),
  },
  // NAV snapshot eviction runs inside the generation tx.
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
  // Generation derives each occurrence's toAmount from the latest rate; default
  // to a concrete value so the TZ/advance tests still produce rows. Tests that
  // care about the rate override this per-case.
  convertAmount: jest.fn().mockResolvedValue(new Decimal(780)),
};

function makeRfc(
  overrides: Partial<RecurringFXConversion> = {},
): RecurringFXConversion {
  return {
    id: 'rfc-1',
    portfolioId: 'portfolio-1',
    fromCurrency: 'USD',
    fromAmount: new Decimal(100),
    toCurrency: 'HKD',
    transactionCostCurrency: 'USD',
    transactionCost: new Decimal(0),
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
    legacyWatermark: false,
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

interface RecurringFxConversionsServiceInternals {
  generateFXConversionsForRecurring: (
    tx: typeof mockPrisma,
    rfc: RecurringFXConversion,
    upToDate: Date,
    timezone: string,
  ) => Promise<number>;
}

describe('RecurringFxConversionsService — timezone-aware occurrence advancement', () => {
  let service: RecurringFxConversionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    // Reset the rate each test (clearAllMocks keeps implementations, so a
    // per-test override would otherwise leak forward).
    mockPortfolio.convertAmount.mockResolvedValue(new Decimal(780));
    tx.fXConversion.createMany.mockResolvedValue({ count: 0 });
    tx.fXConversion.count.mockResolvedValue(0);
    tx.recurringFXConversion.update.mockResolvedValue({});
    tx.recurringFXConversion.count.mockResolvedValue(0);
    tx.recurringFXConversion.create.mockImplementation(
      // A real create returns the money columns as Decimals, whatever type
      // the service wrote them with.
      (args: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...makeRfc(),
          ...args.data,
          fromAmount: asDbDecimal(args.data.fromAmount as string),
          transactionCost: asDbDecimal(args.data.transactionCost as string),
        }),
    );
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

  it('scopes the AFTER_COUNT seed count to the template portfolio (a row forged to point at a foreign template cannot skew the quota)', async () => {
    const rfc = makeRfc({ endType: 'AFTER_COUNT', endCount: 5 });

    await (
      service as unknown as RecurringFxConversionsServiceInternals
    ).generateFXConversionsForRecurring(
      mockPrisma,
      rfc,
      new Date('2026-03-20T00:00:00.000Z'),
      'UTC',
    );

    expect(tx.fXConversion.count).toHaveBeenCalledWith({
      where: { recurringFXConversionId: 'rfc-1', portfolioId: 'portfolio-1' },
    });
  });

  it('moves a drifted legacy watermark onto the schedule once (no second entry for it)', async () => {
    // Monthly on the 31st (UTC) that drifted to the 28th: the 28 May entry
    // is May's, so the next is 30 Jun, not 31 May.
    const rfc = makeRfc({
      frequency: 'MONTHLY',
      startDate: new Date('2026-01-31T00:00:00.000Z'),
      lastGeneratedDate: new Date('2026-05-28T00:00:00.000Z'),
      legacyWatermark: true,
    });
    tx.recurringFXConversion.update.mockImplementationOnce(
      ({ data }: { data: Partial<RecurringFXConversion> }) =>
        Promise.resolve({ ...rfc, ...data }),
    );

    await (
      service as unknown as RecurringFxConversionsServiceInternals
    ).generateFXConversionsForRecurring(
      mockPrisma,
      rfc,
      new Date('2026-07-01T00:00:00.000Z'),
      'UTC',
    );

    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    expect(created.map((row) => row.date)).toEqual([
      new Date('2026-06-30T00:00:00.000Z'),
    ]);
  });

  it('portfolio-scopes the create-time AFTER_COUNT total count', async () => {
    await service.create('user-1', {
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'HKD',
      transactionCostCurrency: 'USD',
      transactionCost: '0',
      tags: [],
      frequency: 'MONTHLY',
      interval: 1,
      startDate: '2026-01-01T00:00:00.000Z',
      endType: 'AFTER_COUNT',
      endCount: 5,
    });

    expect(tx.fXConversion.count).toHaveBeenCalledWith({
      where: { recurringFXConversionId: 'rfc-1', portfolioId: 'portfolio-1' },
    });
  });

  it('derives each generated occurrence toAmount from the latest FX rate', async () => {
    mockPortfolio.convertAmount.mockResolvedValue(new Decimal('781.5'));
    const rfc = makeRfc({
      frequency: 'MONTHLY',
      interval: 1,
      endType: 'NEVER',
      fromAmount: new Decimal(100),
      fromCurrency: 'USD',
      toCurrency: 'HKD',
      startDate: new Date('2026-02-15T09:00:00.000Z'),
      lastGeneratedDate: new Date('2026-02-15T09:00:00.000Z'),
    });
    tx.recurringFXConversion.findMany.mockResolvedValue([rfc]);

    jest.useFakeTimers({ now: new Date('2026-03-20T00:00:00.000Z') });
    await service.regenerate('user-1');
    jest.useRealTimers();

    // Rate looked up once for the source amount + currency pair…
    expect(mockPortfolio.convertAmount).toHaveBeenCalledWith(
      rfc.fromAmount,
      'USD',
      'HKD',
    );
    // …and every generated row carries that rate-derived toAmount.
    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    expect(created.length).toBeGreaterThan(0);
    expect(
      created.every((row) => (row.toAmount as Decimal).toString() === '781.5'),
    ).toBe(true);
  });

  it('defers generation when the FX rate is unavailable (no rows, watermark untouched)', async () => {
    // convertAmount returns null → rate unavailable. Generation must NOT
    // fabricate a toAmount; it generates nothing and leaves the watermark so the
    // occurrence retries next tick (convention 14 / gap-never-fabricate).
    mockPortfolio.convertAmount.mockResolvedValue(null);
    const rfc = makeRfc({
      frequency: 'MONTHLY',
      interval: 1,
      endType: 'NEVER',
      startDate: new Date('2026-02-15T09:00:00.000Z'),
      lastGeneratedDate: new Date('2026-02-15T09:00:00.000Z'),
    });
    tx.recurringFXConversion.findMany.mockResolvedValue([rfc]);

    jest.useFakeTimers({ now: new Date('2026-03-20T00:00:00.000Z') });
    const result = await service.regenerate('user-1');
    jest.useRealTimers();

    expect(result.generated).toBe(0);
    expect(tx.fXConversion.createMany).not.toHaveBeenCalled();
    // The watermark update only fires when rows are actually generated.
    expect(tx.recurringFXConversion.update).not.toHaveBeenCalled();
    // Most important: NO partial money movement — Balance is untouched, so the
    // source currency isn't debited without crediting the target.
    expect(tx.balance.update).not.toHaveBeenCalled();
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

  it('a month end clamps only that month (31st → Feb 28 → Mar 31)', async () => {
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
    // February has no 31st → its last day; March is back on the 31st.
    expect(created.map((row) => (row.date as Date).toISOString())).toEqual([
      '2026-02-28T00:00:00.000Z',
      '2026-03-31T00:00:00.000Z',
    ]);
  });

  it('seeds a future-only watermark on create for a past-dated startDate', async () => {
    jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

    await service.create('user-1', {
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'HKD',
      transactionCostCurrency: 'USD',
      transactionCost: '0',
      tags: [],
      frequency: 'MONTHLY',
      interval: 1,
      startDate: '2026-01-01T00:00:00.000Z',
      endType: 'NEVER',
    });

    const createArg = (
      tx.recurringFXConversion.create.mock.calls as [
        { data: { lastGeneratedDate: Date | null } },
      ][]
    )[0][0];
    expect(createArg.data.lastGeneratedDate).toEqual(
      new Date('2026-04-11T12:00:00.000Z'),
    );

    jest.useRealTimers();
  });

  it('backfills occurrences from startDate when backfillFromStartDate is true', async () => {
    mockPortfolio.convertAmount.mockResolvedValue(new Decimal(780));
    // Real Prisma returns Decimal amounts on the created row; the default mock
    // spreads the DTO's string fromAmount, so coerce them here (the backfill
    // path feeds the row through fxConversionEffects, which needs Decimals).
    tx.recurringFXConversion.create.mockImplementationOnce(
      (args: { data: Record<string, unknown> }) =>
        Promise.resolve({
          ...makeRfc(),
          ...args.data,
          fromAmount: new Decimal(100),
          transactionCost: new Decimal(0),
        }),
    );
    jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

    await service.create('user-1', {
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'HKD',
      transactionCostCurrency: 'USD',
      transactionCost: '0',
      tags: [],
      frequency: 'MONTHLY',
      interval: 1,
      startDate: '2026-01-01T00:00:00.000Z',
      endType: 'NEVER',
      backfillFromStartDate: true,
    });

    jest.useRealTimers();

    // Past occurrences materialized from startDate (Jan 1) up to now (Apr 11):
    // Jan / Feb / Mar / Apr 1 → 4 rows, each valued at the latest rate (780).
    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    expect(created).toHaveLength(4);
    expect((created[0].date as Date).toISOString()).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect(
      created.every((row) => (row.toAmount as Decimal).toString() === '780'),
    ).toBe(true);
    // The backfill moves balances (cumulative per-currency delta × rows).
    expect(tx.balance.update).toHaveBeenCalled();
  });

  it('leaves a null watermark on create for a future-dated startDate', async () => {
    jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

    await service.create('user-1', {
      fromCurrency: 'USD',
      fromAmount: '100',
      toCurrency: 'HKD',
      transactionCostCurrency: 'USD',
      transactionCost: '0',
      tags: [],
      frequency: 'MONTHLY',
      interval: 1,
      startDate: '2026-05-01T00:00:00.000Z',
      endType: 'NEVER',
    });

    const createArg = (
      tx.recurringFXConversion.create.mock.calls as [
        { data: { lastGeneratedDate: Date | null } },
      ][]
    )[0][0];
    expect(createArg.data.lastGeneratedDate).toBeNull();

    jest.useRealTimers();
  });

  it('rejects create once the portfolio holds the max number of templates', async () => {
    tx.recurringFXConversion.count.mockResolvedValue(100);

    await expect(
      service.create('user-1', {
        fromCurrency: 'USD',
        fromAmount: '100',
        toCurrency: 'HKD',
        transactionCostCurrency: 'USD',
        transactionCost: '0',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endType: 'NEVER',
      }),
    ).rejects.toThrow();

    expect(tx.recurringFXConversion.create).not.toHaveBeenCalled();
  });

  it('generateDueForAllTemplates generates due occurrences and isolates failures', async () => {
    const rfcOk = makeRfc({
      id: 'rfc-ok',
      endType: 'NEVER',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
    });
    const rfcBad = makeRfc({
      id: 'rfc-bad',
      endType: 'NEVER',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
    });

    mockPrisma.recurringFXConversion.findMany.mockResolvedValueOnce([
      { id: 'rfc-ok', portfolio: { userId: 'user-1' } },
      { id: 'rfc-bad', portfolio: { userId: 'user-2' } },
    ]);

    tx.recurringFXConversion.findUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve(where.id === 'rfc-ok' ? rfcOk : rfcBad),
    );

    tx.fXConversion.createMany.mockImplementation(
      (args: { data: Prisma.FXConversionCreateManyInput[] }) => {
        if (args.data[0]?.recurringFXConversionId === 'rfc-bad') {
          return Promise.reject(new Error('boom'));
        }
        return Promise.resolve({ count: args.data.length });
      },
    );

    const result = await service.generateDueForAllTemplates(
      new Date('2026-04-15T00:00:00.000Z'),
    );

    expect(result.processed).toBe(2);
    expect(result.generated).toBe(3);
    expect(result.failed).toBe(1);
  });

  it('generates the startDate occurrence inclusively when the watermark is null', async () => {
    const rfc = makeRfc({
      endType: 'NEVER',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      lastGeneratedDate: null,
    });

    const generated = await (
      service as unknown as RecurringFxConversionsServiceInternals
    ).generateFXConversionsForRecurring(
      mockPrisma,
      rfc,
      new Date('2026-03-15T00:00:00.000Z'),
      'UTC',
    );

    expect(generated).toBe(3);
    const created = (
      tx.fXConversion.createMany.mock.calls as [
        { data: Prisma.FXConversionCreateManyInput[] },
      ][]
    )[0][0].data;
    expect(created[0].date).toEqual(new Date('2026-01-01T00:00:00.000Z'));
  });

  it('handleScheduledGeneration swallows a failed run and resets the guard', async () => {
    const spy = jest
      .spyOn(service, 'generateDueForAllTemplates')
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ processed: 0, generated: 0, failed: 0 });

    await expect(service.handleScheduledGeneration()).resolves.toBeUndefined();
    await service.handleScheduledGeneration();
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

/**
 * `remainingCount` parity with recurring cashflows. The convention-14 contract
 * is central here: NEVER / ON_DATE templates have NO count to remain, so the
 * field must be `null` (NOT a fabricated 0); AFTER_COUNT yields a real integer
 * = endCount − generated, floored at 0.
 */
describe('RecurringFxConversionsService — findAll remainingCount', () => {
  let service: RecurringFxConversionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    tx.fXConversion.groupBy.mockResolvedValue([]);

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

  it('returns null (not 0) for NEVER and ON_DATE templates', async () => {
    tx.recurringFXConversion.findMany.mockResolvedValue([
      makeRfc({ id: 'never-1', endType: 'NEVER' }),
      makeRfc({
        id: 'ondate-1',
        endType: 'ON_DATE',
        endDate: new Date('2027-01-01T00:00:00.000Z'),
      }),
    ]);

    const result = await service.findAll('user-1');

    expect(result.find((r) => r.id === 'never-1')!.remainingCount).toBeNull();
    expect(result.find((r) => r.id === 'ondate-1')!.remainingCount).toBeNull();
    // NEVER / ON_DATE never need the count query.
    expect(tx.fXConversion.groupBy).not.toHaveBeenCalled();
  });

  it('returns endCount − generated for AFTER_COUNT, floored at 0', async () => {
    tx.recurringFXConversion.findMany.mockResolvedValue([
      makeRfc({ id: 'ac-3-of-5', endType: 'AFTER_COUNT', endCount: 5 }),
      makeRfc({ id: 'ac-untouched', endType: 'AFTER_COUNT', endCount: 4 }),
      makeRfc({ id: 'ac-overrun', endType: 'AFTER_COUNT', endCount: 2 }),
    ]);
    tx.fXConversion.groupBy.mockResolvedValue([
      { recurringFXConversionId: 'ac-3-of-5', _count: { id: 2 } },
      { recurringFXConversionId: 'ac-overrun', _count: { id: 7 } },
    ]);

    const result = await service.findAll('user-1');

    // Quota counts are portfolio-scoped: a row forged to point at a foreign
    // template must never skew them.
    expect(tx.fXConversion.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          recurringFXConversionId: {
            in: ['ac-3-of-5', 'ac-untouched', 'ac-overrun'],
          },
          portfolioId: 'portfolio-1',
        },
      }),
    );

    // 5 − 2 generated = 3 remaining.
    expect(result.find((r) => r.id === 'ac-3-of-5')!.remainingCount).toBe(3);
    // No generated rows yet → full endCount remains.
    expect(result.find((r) => r.id === 'ac-untouched')!.remainingCount).toBe(4);
    // Generated (7) exceeds endCount (2) → floored at 0, never negative.
    expect(result.find((r) => r.id === 'ac-overrun')!.remainingCount).toBe(0);
  });
});
