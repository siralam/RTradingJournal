import { Prisma } from '@prisma/client';
import { AiUsageService } from './ai-usage.service';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from './entitlements.service';

type LedgerMock = {
  findUnique: jest.Mock;
};

function build() {
  const ledger: LedgerMock = {
    findUnique: jest.fn(),
  };
  const executeRaw = jest.fn().mockResolvedValue(1);
  const prisma = {
    aiUsageLedger: ledger,
    $executeRaw: executeRaw,
  } as unknown as PrismaService;
  const entitlements = {
    getAiMonthlyCapUsd: jest.fn(),
  } as unknown as jest.Mocked<Pick<EntitlementsService, 'getAiMonthlyCapUsd'>>;
  const service = new AiUsageService(
    prisma,
    entitlements as unknown as EntitlementsService,
  );
  return { service, ledger, executeRaw, entitlements };
}

describe('AiUsageService', () => {
  describe('periodMonth', () => {
    it('is the UTC YYYY-MM bucket', () => {
      const { service } = build();
      expect(service.periodMonth(new Date('2026-06-21T23:30:00Z'))).toBe(
        '2026-06',
      );
      // An instant that is still May in UTC but June in a +ve timezone stays May.
      expect(service.periodMonth(new Date('2026-05-31T23:00:00Z'))).toBe(
        '2026-05',
      );
    });
  });

  describe('getCurrentMonthSpendUsd', () => {
    it('returns 0 when there is no ledger row', async () => {
      const { service, ledger } = build();
      ledger.findUnique.mockResolvedValue(null);
      const spent = await service.getCurrentMonthSpendUsd('u1');
      expect(spent.toString()).toBe('0');
    });

    it('returns the stored decimal spend', async () => {
      const { service, ledger } = build();
      ledger.findUnique.mockResolvedValue({
        costUsd: new Prisma.Decimal('0.1234'),
      });
      const spent = await service.getCurrentMonthSpendUsd('u1');
      expect(spent.toString()).toBe('0.1234');
    });
  });

  describe('hasReachedCap', () => {
    it('false when spend is below the cap', async () => {
      const { service, ledger, entitlements } = build();
      entitlements.getAiMonthlyCapUsd.mockResolvedValue(
        new Prisma.Decimal('0.20'),
      );
      ledger.findUnique.mockResolvedValue({
        costUsd: new Prisma.Decimal('0.19'),
      });
      expect(await service.hasReachedCap('u1')).toBe(false);
    });

    it('true when spend equals the cap (>= is the rule)', async () => {
      const { service, ledger, entitlements } = build();
      entitlements.getAiMonthlyCapUsd.mockResolvedValue(
        new Prisma.Decimal('0.20'),
      );
      ledger.findUnique.mockResolvedValue({
        costUsd: new Prisma.Decimal('0.20'),
      });
      expect(await service.hasReachedCap('u1')).toBe(true);
    });

    it('true when spend exceeds the cap (post-overshoot)', async () => {
      const { service, ledger, entitlements } = build();
      entitlements.getAiMonthlyCapUsd.mockResolvedValue(
        new Prisma.Decimal('0.20'),
      );
      ledger.findUnique.mockResolvedValue({
        costUsd: new Prisma.Decimal('0.25'),
      });
      expect(await service.hasReachedCap('u1')).toBe(true);
    });
  });

  describe('recordUsage', () => {
    it('runs one atomic insert-or-increment for a positive cost', async () => {
      const { service, executeRaw } = build();
      await service.recordUsage('u1', new Prisma.Decimal('0.05'));
      expect(executeRaw).toHaveBeenCalledTimes(1);
      // Tagged-template call: (strings, ...values). The cost is one of the values.
      const calls = executeRaw.mock.calls as unknown[][];
      const values = calls[0].slice(1);
      expect(
        values.some(
          (v) => v instanceof Prisma.Decimal && v.toString() === '0.05',
        ),
      ).toBe(true);
    });

    it('is a no-op for a zero or negative cost (never fabricates spend)', async () => {
      const { service, executeRaw } = build();
      await service.recordUsage('u1', new Prisma.Decimal('0'));
      await service.recordUsage('u1', new Prisma.Decimal('-1'));
      expect(executeRaw).not.toHaveBeenCalled();
    });
  });
});
