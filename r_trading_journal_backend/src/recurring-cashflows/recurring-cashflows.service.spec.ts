import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { RecurringCashflowsService } from './recurring-cashflows.service';
import { PrismaService } from '../prisma/prisma.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { Decimal } from '../common/decimal';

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
    count: jest.fn(),
  },
  cashflow: {
    createMany: jest.fn(),
    findFirst: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
  balance: {
    update: jest.fn(),
  },
  // getUserTimezone now reads inside the $transaction callback (so a
  // concurrent settings-update PATCH can't sneak a TZ change between
  // template reads). Mock returns UTC by default — individual cases
  // override with `mockResolvedValue` (sticky, not `Once`) for clarity.
  userSettings: {
    findUnique: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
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
};

interface RecurringCashflowsServiceInternals {
  generateCashflowsForRecurring: (
    tx: typeof mockPrisma,
    rc: RecurringCashflow,
    upToDate: Date,
    timezone: string,
  ) => Promise<number>;
}

function makeRc(overrides: Partial<RecurringCashflow> = {}): RecurringCashflow {
  return {
    id: 'rc-1',
    portfolioId: 'portfolio-1',
    type: 'COST',
    currency: 'USD',
    amount: new Decimal(100),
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
    legacyWatermark: false,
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
    tx.recurringCashflow.count.mockResolvedValue(0);
    tx.cashflow.count.mockResolvedValue(0);
    tx.balance.update.mockResolvedValue({});
    // Default to UTC for all tests (re-applied after clearAllMocks so
    // individual tests can override with mockResolvedValue safely).
    tx.userSettings.findUnique.mockResolvedValue({ timezone: 'UTC' });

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

      // The generator evicts the NAV snapshot from the EARLIEST generated
      // occurrence forward (here the 2026-01-01 backfill start).
      const evictCall = (
        tx.navSnapshot.deleteMany.mock.calls as [
          { where: { date: { gte: Date } } },
        ][]
      )[0][0];
      expect(evictCall.where.date.gte).toEqual(
        new Date('2026-01-01T00:00:00.000Z'),
      );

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

      // The create-time AFTER_COUNT total is portfolio-scoped, like every
      // other quota count.
      expect(tx.cashflow.count).toHaveBeenCalledWith({
        where: { recurringCashflowId: 'rc-1', portfolioId: 'portfolio-1' },
      });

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

  describe('a template from before the fixed schedule (legacyWatermark)', () => {
    // "Monthly on the 31st" (UTC) that the old scheduler let drift to the
    // 28th: its last entry, 28 Sep, is September's.
    const legacy = (lastGeneratedDate: Date) =>
      makeRc({
        frequency: 'MONTHLY',
        startDate: new Date('2026-01-31T16:00:00.000Z'),
        lastGeneratedDate,
        legacyWatermark: true,
      });
    const generate = (rc: RecurringCashflow) =>
      (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-11-15T00:00:00.000Z'),
        'UTC',
      );
    const run = async (rc: RecurringCashflow) => {
      tx.recurringCashflow.update.mockImplementationOnce(
        ({ data }: { data: Partial<RecurringCashflow> }) =>
          Promise.resolve({ ...rc, ...data }),
      );
      await generate(rc);
      const update = (
        tx.recurringCashflow.update.mock.calls as [
          { data: Prisma.RecurringCashflowUpdateInput },
        ][]
      )[0][0].data;
      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      return { update, dates: created.map((c) => c.date) };
    };

    it('moves the drifted watermark onto the schedule once, so September is not made twice', async () => {
      const { update, dates } = await run(
        legacy(new Date('2026-09-28T16:00:00.000Z')),
      );
      expect(update).toEqual({
        lastGeneratedDate: new Date('2026-09-30T16:00:00.000Z'),
        legacyWatermark: false,
      });
      expect(dates).toEqual([new Date('2026-10-31T16:00:00.000Z')]);
    });

    it('keeps a watermark that is not on the old schedule (a create-time seed)', async () => {
      const { update, dates } = await run(
        legacy(new Date('2026-09-29T08:00:00.000Z')),
      );
      expect(update).toEqual({
        lastGeneratedDate: new Date('2026-09-29T08:00:00.000Z'),
        legacyWatermark: false,
      });
      expect(dates).toEqual([
        new Date('2026-09-30T16:00:00.000Z'),
        new Date('2026-10-31T16:00:00.000Z'),
      ]);
    });

    it('does nothing extra for a template made after the change', async () => {
      const rc = makeRc({
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      });
      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-04-01T00:00:00.000Z'),
        'UTC',
      );
      expect(tx.recurringCashflow.update).not.toHaveBeenCalled();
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
        'UTC',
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
        'UTC',
      );

      expect(tx.cashflow.createMany).not.toHaveBeenCalled();
    });

    it('scopes the seed count to the template portfolio (a row forged to point at a foreign template cannot skew the quota)', async () => {
      const rc = makeRc({
        endType: 'AFTER_COUNT',
        endCount: 12,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      });
      tx.cashflow.count.mockResolvedValue(4);

      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-05-15T00:00:00.000Z'),
        'UTC',
      );

      expect(tx.cashflow.count).toHaveBeenCalledWith({
        where: { recurringCashflowId: 'rc-1', portfolioId: 'portfolio-1' },
      });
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
        'UTC',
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
        'UTC',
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
        'UTC',
      );
      expect(gen3).toBe(0);
    });
  });

  describe('findAll: AFTER_COUNT quota scope', () => {
    it('portfolio-scopes the batched groupBy count', async () => {
      tx.recurringCashflow.findMany.mockResolvedValue([
        makeRc({ endType: 'AFTER_COUNT', endCount: 5 }),
      ]);
      tx.cashflow.groupBy.mockResolvedValue([]);

      await service.findAll('user-1');

      expect(tx.cashflow.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            recurringCashflowId: { in: ['rc-1'] },
            portfolioId: 'portfolio-1',
          },
        }),
      );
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
        'UTC',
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
        'UTC',
      );

      expect(generated).toBe(2);
    });
  });

  describe('timezone-aware occurrence advancement', () => {
    it('uses the user timezone for monthly advance, crossing Europe/London DST', async () => {
      // User's TZ is Europe/London. Monthly schedule starts on
      // 2026-02-15 09:00 GMT (= UTC 09:00) and `regenerate` runs at
      // 2026-04-30 (past Apr 15, past the DST transition on Mar 29).
      // Expected occurrences:
      //   Mar 15 09:00 GMT  = UTC 09:00 (before DST start)
      //   Apr 15 09:00 BST  = UTC 08:00 (after DST start)
      tx.userSettings.findUnique.mockResolvedValue({
        timezone: 'Europe/London',
      });

      const rc = makeRc({
        frequency: 'MONTHLY',
        interval: 1,
        endType: 'NEVER',
        startDate: new Date('2026-02-15T09:00:00.000Z'),
        lastGeneratedDate: new Date('2026-02-15T09:00:00.000Z'),
      });
      tx.recurringCashflow.findMany.mockResolvedValue([rc]);

      jest.useFakeTimers({ now: new Date('2026-04-30T00:00:00.000Z') });
      await service.regenerate('user-1');
      jest.useRealTimers();

      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created.map((c) => (c.date as Date).toISOString())).toEqual([
        '2026-03-15T09:00:00.000Z',
        '2026-04-15T08:00:00.000Z',
      ]);
    });

    it('a month end clamps only that month (31st → Feb 28 → Mar 31)', async () => {
      tx.userSettings.findUnique.mockResolvedValue({
        timezone: 'UTC',
      });
      const rc = makeRc({
        frequency: 'MONTHLY',
        interval: 1,
        endType: 'NEVER',
        startDate: new Date('2026-01-31T00:00:00.000Z'),
        lastGeneratedDate: new Date('2026-01-31T00:00:00.000Z'),
      });
      tx.recurringCashflow.findMany.mockResolvedValue([rc]);

      jest.useFakeTimers({ now: new Date('2026-04-15T00:00:00.000Z') });
      await service.regenerate('user-1');
      jest.useRealTimers();

      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      // Every month comes from the template's 31st: February has no 31st, so
      // it uses its last day (the 28th) — for February only. March is back on
      // the 31st (the old scheduler stayed on the 28th from then on).
      expect(created.map((c) => (c.date as Date).toISOString())).toEqual([
        '2026-02-28T00:00:00.000Z',
        '2026-03-31T00:00:00.000Z',
      ]);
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
          { data: { amount: { increment: Decimal } } },
        ][]
      )[0][0];
      expect(balanceCall.data.amount.increment.toString()).toBe('-400');

      jest.useRealTimers();
    });
  });

  describe('create: future-only watermark seed (no backfill)', () => {
    it('seeds lastGeneratedDate to now for a past-dated startDate so the scheduler is future-only', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        lastGeneratedDate: null,
      });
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
        // no backfillFromStartDate
      });

      // No occurrences materialised at create time...
      expect(tx.cashflow.createMany).not.toHaveBeenCalled();
      // ...but the watermark is seeded to "now" so past occurrences are skipped.
      const updateCall = (
        tx.recurringCashflow.update.mock.calls as [
          { data: Prisma.RecurringCashflowUpdateInput },
        ][]
      )[0][0];
      expect(updateCall.data.lastGeneratedDate).toEqual(
        new Date('2026-04-11T12:00:00.000Z'),
      );

      jest.useRealTimers();
    });

    it('leaves lastGeneratedDate null for a future-dated startDate so its first occurrence still fires', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({
        startDate: new Date('2026-05-01T00:00:00.000Z'),
        lastGeneratedDate: null,
      });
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
      });

      expect(tx.cashflow.createMany).not.toHaveBeenCalled();
      expect(tx.recurringCashflow.update).not.toHaveBeenCalled();

      jest.useRealTimers();
    });
  });

  describe('create: per-portfolio template cap', () => {
    it('rejects creation once the portfolio holds the max number of templates', async () => {
      tx.recurringCashflow.count.mockResolvedValue(100);

      await expect(
        service.create('user-1', {
          type: 'COST',
          currency: 'USD',
          amount: '100',
          tags: [],
          frequency: 'MONTHLY',
          interval: 1,
          startDate: '2026-01-01T00:00:00.000Z',
          endType: 'NEVER',
        }),
      ).rejects.toThrow();

      expect(tx.recurringCashflow.create).not.toHaveBeenCalled();
    });
  });

  describe('generateDueForAllTemplates (scheduled, all users)', () => {
    it('generates due occurrences for every active template and isolates failures', async () => {
      const rcOk = makeRc({
        id: 'rc-ok',
        endType: 'NEVER',
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
      });
      const rcBad = makeRc({
        id: 'rc-bad',
        endType: 'NEVER',
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
      });

      // A single short page (2 < SCAN_BATCH_SIZE) stops the scan after one
      // fetch — no second page is requested, so don't queue an unused one
      // (a leftover mockResolvedValueOnce survives clearAllMocks and would
      // leak into the next test's first findMany call).
      mockPrisma.recurringCashflow.findMany.mockResolvedValueOnce([
        { id: 'rc-ok', portfolio: { userId: 'user-1' } },
        { id: 'rc-bad', portfolio: { userId: 'user-2' } },
      ]);

      tx.recurringCashflow.findUnique.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === 'rc-ok' ? rcOk : rcBad),
      );

      // rc-bad blows up inside its own transaction; rc-ok still generates.
      tx.cashflow.createMany.mockImplementation(
        (args: { data: Prisma.CashflowCreateManyInput[] }) => {
          if (args.data[0]?.recurringCashflowId === 'rc-bad') {
            return Promise.reject(new Error('boom'));
          }
          return Promise.resolve({ count: args.data.length });
        },
      );

      const result = await service.generateDueForAllTemplates(
        new Date('2026-04-15T00:00:00.000Z'),
      );

      expect(result.processed).toBe(2);
      // rc-ok: Feb, Mar, Apr from a Jan-01 watermark.
      expect(result.generated).toBe(3);
      expect(result.failed).toBe(1);
    });

    it('returns zero work when there are no active templates', async () => {
      mockPrisma.recurringCashflow.findMany.mockResolvedValueOnce([]);

      const result = await service.generateDueForAllTemplates(
        new Date('2026-04-15T00:00:00.000Z'),
      );

      expect(result).toEqual({ processed: 0, generated: 0, failed: 0 });
    });

    it('paginates with a cursor across more than one page', async () => {
      const page1 = Array.from({ length: 200 }, (_, i) => ({
        id: `rc-${i}`,
        portfolio: { userId: 'user-1' },
      }));
      mockPrisma.recurringCashflow.findMany
        .mockResolvedValueOnce(page1)
        .mockResolvedValueOnce([
          { id: 'rc-200', portfolio: { userId: 'user-1' } },
        ]);

      // Future-dated template → nothing generated, so the scan stays cheap and
      // we only exercise the cursor advancement.
      tx.recurringCashflow.findUnique.mockResolvedValue(
        makeRc({
          startDate: new Date('2099-01-01T00:00:00.000Z'),
          lastGeneratedDate: null,
        }),
      );

      const result = await service.generateDueForAllTemplates(
        new Date('2026-04-15T00:00:00.000Z'),
      );

      expect(mockPrisma.recurringCashflow.findMany).toHaveBeenCalledTimes(2);
      const secondCall = (
        mockPrisma.recurringCashflow.findMany.mock.calls as [
          { cursor?: { id: string }; skip?: number },
        ][]
      )[1][0];
      expect(secondCall.cursor).toEqual({ id: 'rc-199' });
      expect(secondCall.skip).toBe(1);
      expect(result.processed).toBe(201);
      expect(result.generated).toBe(0);
    });
  });

  describe('handleScheduledGeneration (cron entry point)', () => {
    it('generates the startDate occurrence INCLUSIVELY when the watermark is null', async () => {
      // A future-dated template that has come due keeps a null watermark; its
      // first occurrence must be startDate itself (the behaviour that changed
      // from the old getNextOccurrence(startDate) which skipped it).
      const rc = makeRc({
        endType: 'NEVER',
        startDate: new Date('2026-01-01T00:00:00.000Z'),
        lastGeneratedDate: null,
      });

      const generated = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        mockPrisma,
        rc,
        new Date('2026-03-15T00:00:00.000Z'),
        'UTC',
      );

      expect(generated).toBe(3);
      const created = (
        tx.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created[0].date).toEqual(new Date('2026-01-01T00:00:00.000Z'));
    });

    it('skips the tick while a previous run is still in flight', async () => {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const spy = jest
        .spyOn(service, 'generateDueForAllTemplates')
        .mockImplementation(() =>
          gate.then(() => ({ processed: 0, generated: 0, failed: 0 })),
        );

      const first = service.handleScheduledGeneration(); // holds the guard
      await service.handleScheduledGeneration(); // re-entry → no-op
      expect(spy).toHaveBeenCalledTimes(1);

      release();
      await first;
      spy.mockRestore();
    });

    it('swallows a failed run and resets the in-flight guard', async () => {
      const spy = jest
        .spyOn(service, 'generateDueForAllTemplates')
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ processed: 0, generated: 0, failed: 0 });

      await expect(
        service.handleScheduledGeneration(),
      ).resolves.toBeUndefined();
      await service.handleScheduledGeneration(); // guard reset → runs again
      expect(spy).toHaveBeenCalledTimes(2);
      spy.mockRestore();
    });
  });
});
