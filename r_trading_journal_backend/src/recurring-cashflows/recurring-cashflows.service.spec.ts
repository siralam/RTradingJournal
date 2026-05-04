import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { RecurringCashflowsService } from './recurring-cashflows.service';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';

/**
 * Migrated from the userId-based shape after the Step A schema redesign.
 * Intentions preserved:
 *   - backfill generates from startDate up to today (inclusive)
 *   - AFTER_COUNT enforces a hard cap that survives across multiple regenerate calls
 *   - NEVER + ON_DATE sanity (indefinite vs cutoff)
 *
 * What's new vs. the old spec:
 *   - mocks include `$transaction` (write paths now wrap in one) and `balance.update`
 *     (every cashflow generation also adjusts the per-currency Balance row)
 *   - PortfolioService.getDefaultPortfolioId is mocked to return 'portfolio-1'
 *   - rc fixture uses portfolioId, not userId
 */

const tx = {
  recurringCashflow: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  cashflow: {
    createMany: jest.fn(),
    count: jest.fn(),
  },
  balance: {
    update: jest.fn(),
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

interface RecurringCashflowsServiceInternals {
  generateCashflowsForRecurring: (
    tx: typeof mockPrisma,
    rc: RecurringCashflow,
    upToDate: Date,
  ) => Promise<number>;
}

function makeRc(overrides: Partial<RecurringCashflow> = {}): RecurringCashflow {
  return {
    id: 'rc-1',
    portfolioId: 'portfolio-1',
    type: 'COST',
    currency: 'USD',
    amount: new Prisma.Decimal(100),
    remarks: null,
    tags: [],
    frequency: 'MONTHLY',
    interval: 1,
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endType: 'NEVER',
    endCount: null,
    endDate: null,
    isActive: true,
    lastGeneratedDate: null,
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('RecurringCashflowsService', () => {
  let service: RecurringCashflowsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    tx.cashflow.createMany.mockResolvedValue({ count: 0 });
    tx.recurringCashflow.update.mockResolvedValue({});
    tx.cashflow.count.mockResolvedValue(0);
    tx.balance.update.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecurringCashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PortfolioService, useValue: mockPortfolio },
      ],
    }).compile();

    service = module.get<RecurringCashflowsService>(RecurringCashflowsService);
  });

  describe('backfillCashflows (via create with backfillFromStartDate)', () => {
    it('generates cashflows from startDate up to today inclusive', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ endType: 'NEVER' });
      tx.recurringCashflow.create.mockResolvedValue(rc);

      await service.create('user-1', {
        type: 'COST',
        currency: 'USD',
        amount: '100',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endType: 'NEVER',
        backfillFromStartDate: true,
      });

      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created).toHaveLength(4);
      expect(created[0].date).toEqual(new Date('2026-01-01T00:00:00.000Z'));
      expect(created[3].date).toEqual(new Date('2026-04-01T00:00:00.000Z'));

      jest.useRealTimers();
    });

    it('stops at endCount and does not exceed it', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ endType: 'AFTER_COUNT', endCount: 2 });
      tx.recurringCashflow.create.mockResolvedValue(rc);

      await service.create('user-1', {
        type: 'COST',
        currency: 'USD',
        amount: '100',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endType: 'AFTER_COUNT',
        endCount: 2,
        backfillFromStartDate: true,
      });

      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created).toHaveLength(2);

      jest.useRealTimers();
    });

    it('creates no cashflows when startDate is in the future', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ startDate: new Date('2026-05-01T00:00:00.000Z') });
      tx.recurringCashflow.create.mockResolvedValue(rc);

      await service.create('user-1', {
        type: 'COST',
        currency: 'USD',
        amount: '100',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-05-01T00:00:00.000Z',
        endType: 'NEVER',
        backfillFromStartDate: true,
      });

      expect(tx.cashflow.createMany).not.toHaveBeenCalled();

      jest.useRealTimers();
    });

    it('sets lastGeneratedDate to the last backfilled date', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ endType: 'NEVER' });
      tx.recurringCashflow.create.mockResolvedValue(rc);

      await service.create('user-1', {
        type: 'COST',
        currency: 'USD',
        amount: '100',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endType: 'NEVER',
        backfillFromStartDate: true,
      });

      const updateCall = (
        tx.recurringCashflow.update.mock.calls as [
          { data: Prisma.RecurringCashflowUpdateInput },
        ][]
      )[0][0];
      expect(updateCall.data.lastGeneratedDate).toEqual(
        new Date('2026-04-01T00:00:00.000Z'),
      );

      jest.useRealTimers();
    });
  });

  describe('AFTER_COUNT: regenerate deducts backfilled cashflows from remaining count', () => {
    it('generates only remaining slots after backfill', async () => {
      const rc = makeRc({
        endType: 'AFTER_COUNT',
        endCount: 12,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      });
      tx.recurringCashflow.findMany.mockResolvedValue([rc]);
      tx.cashflow.count.mockResolvedValue(4);

      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-05-15T00:00:00.000Z'),
      );

      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created).toHaveLength(1);
      expect(created[0].date).toEqual(new Date('2026-05-01T00:00:00.000Z'));
    });

    it('generates 0 when endCount is fully consumed by backfill', async () => {
      const rc = makeRc({
        endType: 'AFTER_COUNT',
        endCount: 4,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      });
      tx.recurringCashflow.findMany.mockResolvedValue([rc]);
      tx.cashflow.count.mockResolvedValue(4);

      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-05-15T00:00:00.000Z'),
      );

      expect(tx.cashflow.createMany).not.toHaveBeenCalled();
    });

    it('generates up to remaining slots across multiple regenerate calls', async () => {
      const baseRc = makeRc({ endType: 'AFTER_COUNT', endCount: 6 });

      const rc1 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      };
      tx.cashflow.count.mockResolvedValueOnce(4);
      const gen1 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc1,
        new Date('2026-05-15T00:00:00.000Z'),
      );
      expect(gen1).toBe(1);

      const rc2 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-05-01T00:00:00.000Z'),
      };
      tx.cashflow.count.mockResolvedValueOnce(5);
      const gen2 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc2,
        new Date('2026-06-15T00:00:00.000Z'),
      );
      expect(gen2).toBe(1);

      const rc3 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-06-01T00:00:00.000Z'),
      };
      tx.cashflow.count.mockResolvedValueOnce(6);
      const gen3 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc3,
        new Date('2026-07-15T00:00:00.000Z'),
      );
      expect(gen3).toBe(0);
    });
  });

  describe('generateCashflowsForRecurring – other end conditions', () => {
    it('generates indefinitely for NEVER until upToDate', async () => {
      const rc = makeRc({
        endType: 'NEVER',
        lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
      });

      const generated = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-04-15T00:00:00.000Z'),
      );

      expect(generated).toBe(3);
    });

    it('stops on ON_DATE when currentDate exceeds endDate', async () => {
      const rc = makeRc({
        endType: 'ON_DATE',
        endDate: new Date('2026-03-15T00:00:00.000Z'),
        lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
      });

      const generated = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-06-01T00:00:00.000Z'),
      );

      expect(generated).toBe(2);
    });
  });

  describe('write hooks: balance adjustment', () => {
    it('applies cumulative Balance impact = per-row × rows.length', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });
      const rc = makeRc({ endType: 'NEVER' });
      tx.recurringCashflow.create.mockResolvedValue(rc);

      await service.create('user-1', {
        type: 'COST',
        currency: 'USD',
        amount: '100',
        tags: [],
        frequency: 'MONTHLY',
        interval: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endType: 'NEVER',
        backfillFromStartDate: true,
      });

      // 4 generated rows × COST per-row delta of -100 USD = -400 USD on the
      // (portfolio-1, USD) Balance row.
      expect(tx.balance.update).toHaveBeenCalledTimes(1);
      const balanceCall = (
        tx.balance.update.mock.calls as [
          { data: { amount: { increment: Prisma.Decimal } } },
        ][]
      )[0][0];
      expect(balanceCall.data.amount.increment.toString()).toBe('-400');

      jest.useRealTimers();
    });
  });
});
