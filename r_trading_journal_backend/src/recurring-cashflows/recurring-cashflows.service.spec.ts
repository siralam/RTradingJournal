import { Test, TestingModule } from '@nestjs/testing';
import { Prisma, RecurringCashflow } from '@prisma/client';
import { RecurringCashflowsService } from './recurring-cashflows.service';
import { PrismaService } from '../prisma/prisma.service';

const mockPrisma = {
  recurringCashflow: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  cashflow: {
    createMany: jest.fn(),
    count: jest.fn(),
  },
};

interface RecurringCashflowsServiceInternals {
  generateCashflowsForRecurring: (
    rc: RecurringCashflow,
    upToDate: Date,
  ) => Promise<number>;
}

// Helper to build a recurring cashflow fixture
function makeRc(overrides: Partial<RecurringCashflow> = {}): RecurringCashflow {
  return {
    id: 'rc-1',
    userId: 'user-1',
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
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('RecurringCashflowsService', () => {
  let service: RecurringCashflowsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.cashflow.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.recurringCashflow.update.mockResolvedValue({});
    mockPrisma.cashflow.count.mockResolvedValue(0);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RecurringCashflowsService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<RecurringCashflowsService>(RecurringCashflowsService);
  });

  // ─── backfillCashflows ───────────────────────────────────────────────────────

  describe('backfillCashflows (via create with backfillFromStartDate)', () => {
    it('generates cashflows from startDate up to today inclusive', async () => {
      // Jan 1 → Apr 11 monthly = Jan, Feb, Mar, Apr (4 entries)
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ endType: 'NEVER' });
      mockPrisma.recurringCashflow.create.mockResolvedValue(rc);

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
        mockPrisma.cashflow.createMany.mock.calls as [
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
      mockPrisma.recurringCashflow.create.mockResolvedValue(rc);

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
        mockPrisma.cashflow.createMany.mock.calls as [
          { data: Prisma.CashflowCreateManyInput[] },
        ][]
      )[0][0].data;
      expect(created).toHaveLength(2);

      jest.useRealTimers();
    });

    it('creates no cashflows when startDate is in the future', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ startDate: new Date('2026-05-01T00:00:00.000Z') });
      mockPrisma.recurringCashflow.create.mockResolvedValue(rc);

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

      expect(mockPrisma.cashflow.createMany).not.toHaveBeenCalled();

      jest.useRealTimers();
    });

    it('sets lastGeneratedDate to the last backfilled date', async () => {
      jest.useFakeTimers({ now: new Date('2026-04-11T12:00:00.000Z') });

      const rc = makeRc({ endType: 'NEVER' });
      mockPrisma.recurringCashflow.create.mockResolvedValue(rc);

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
        mockPrisma.recurringCashflow.update.mock.calls as [
          { data: Prisma.RecurringCashflowUpdateInput },
        ][]
      )[0][0];
      expect(updateCall.data.lastGeneratedDate).toEqual(
        new Date('2026-04-01T00:00:00.000Z'),
      );

      jest.useRealTimers();
    });
  });

  // ─── AFTER_COUNT cumulative deduction ───────────────────────────────────────

  describe('AFTER_COUNT: regenerate deducts backfilled cashflows from remaining count', () => {
    it('generates only remaining slots after backfill', async () => {
      // Setup: 12-occurrence monthly since Jan 1, backfilled 4 entries already.
      // On May 15, regenerate should produce only 1 more (May 1), not 12.
      const rc = makeRc({
        endType: 'AFTER_COUNT',
        endCount: 12,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      });
      mockPrisma.recurringCashflow.findMany.mockResolvedValue([rc]);
      // Simulate 4 cashflows already exist from backfill
      mockPrisma.cashflow.count.mockResolvedValue(4);

      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(rc, new Date('2026-05-15T00:00:00.000Z'));

      const created = (
        mockPrisma.cashflow.createMany.mock.calls as [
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
      mockPrisma.recurringCashflow.findMany.mockResolvedValue([rc]);
      mockPrisma.cashflow.count.mockResolvedValue(4); // all 4 already used

      await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(rc, new Date('2026-05-15T00:00:00.000Z'));

      expect(mockPrisma.cashflow.createMany).not.toHaveBeenCalled();
    });

    it('generates up to remaining slots across multiple regenerate calls', async () => {
      // endCount=6, 4 backfilled. First regenerate (May 15) → 1 more (May 1) = 5 total.
      // Second regenerate (Jun 15) with count=5 → 1 more (Jun 1) = 6 total.
      // Third regenerate (Jul 15) with count=6 → 0 more.
      const baseRc = makeRc({ endType: 'AFTER_COUNT', endCount: 6 });

      // --- First regenerate: 4 already exist, lastGeneratedDate=Apr 1 ---
      const rc1 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-04-01T00:00:00.000Z'),
      };
      mockPrisma.cashflow.count.mockResolvedValueOnce(4);
      const gen1 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        rc1,
        new Date('2026-05-15T00:00:00.000Z'),
      );
      expect(gen1).toBe(1);

      // --- Second regenerate: 5 exist, lastGeneratedDate=May 1 ---
      const rc2 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-05-01T00:00:00.000Z'),
      };
      mockPrisma.cashflow.count.mockResolvedValueOnce(5);
      const gen2 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        rc2,
        new Date('2026-06-15T00:00:00.000Z'),
      );
      expect(gen2).toBe(1);

      // --- Third regenerate: 6 exist, limit reached ---
      const rc3 = {
        ...baseRc,
        lastGeneratedDate: new Date('2026-06-01T00:00:00.000Z'),
      };
      mockPrisma.cashflow.count.mockResolvedValueOnce(6);
      const gen3 = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(
        rc3,
        new Date('2026-07-15T00:00:00.000Z'),
      );
      expect(gen3).toBe(0);
    });
  });

  // ─── NEVER / ON_DATE (sanity checks) ────────────────────────────────────────

  describe('generateCashflowsForRecurring – other end conditions', () => {
    it('generates indefinitely for NEVER until upToDate', async () => {
      const rc = makeRc({
        endType: 'NEVER',
        lastGeneratedDate: new Date('2026-01-01T00:00:00.000Z'),
      });

      const generated = await (
        service as unknown as RecurringCashflowsServiceInternals
      ).generateCashflowsForRecurring(rc, new Date('2026-04-15T00:00:00.000Z'));

      // Feb, Mar, Apr = 3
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
      ).generateCashflowsForRecurring(rc, new Date('2026-06-01T00:00:00.000Z'));

      // Feb 1, Mar 1 — Apr 1 > Mar 15 so stops. = 2
      expect(generated).toBe(2);
    });
  });
});
