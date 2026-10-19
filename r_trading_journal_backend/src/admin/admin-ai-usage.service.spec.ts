import { Prisma } from '@prisma/client';
import { AdminAiUsageService } from './admin-ai-usage.service';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { AdminAiUsageQueryDto } from './dto/admin-ai-usage.dto';
import { Decimal } from '../common/decimal';

const CURRENT_MONTH = '2026-07';

function makeService(caps: Record<string, string> = {}): {
  service: AdminAiUsageService;
  prisma: {
    aiUsageLedger: {
      count: jest.Mock;
      aggregate: jest.Mock;
      findMany: jest.Mock;
    };
  };
  resolveEffectiveBatch: jest.Mock;
} {
  const prisma = {
    aiUsageLedger: {
      count: jest.fn(),
      aggregate: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const resolveEffectiveBatch = jest.fn((userIds: string[]) =>
    Promise.resolve(
      new Map(
        userIds.map((id) => [
          id,
          new Map<string, Decimal | boolean>([
            ['ai.monthlyUsdCap', new Decimal(caps[id] ?? '0.20')],
          ]),
        ]),
      ),
    ),
  );
  const entitlements = { resolveEffectiveBatch };
  const aiUsage = { periodMonth: jest.fn().mockReturnValue(CURRENT_MONTH) };
  const service = new AdminAiUsageService(
    prisma as unknown as PrismaService,
    entitlements as unknown as EntitlementsService,
    aiUsage as unknown as AiUsageService,
  );
  return { service, prisma, resolveEffectiveBatch };
}

function query(
  overrides: Partial<AdminAiUsageQueryDto> = {},
): AdminAiUsageQueryDto {
  return { page: 1, pageSize: 50, ...overrides };
}

function ledgerRow(userId: string, costUsd: string) {
  return {
    userId,
    costUsd: new Decimal(costUsd),
    user: { email: `${userId}@example.com`, name: userId },
  };
}

describe('AdminAiUsageService.getMonthUsage', () => {
  it('defaults to the current month and maps rows with caps + month total', async () => {
    const { service, prisma } = makeService({ u1: '5', u2: '0.20' });
    prisma.aiUsageLedger.count.mockResolvedValue(2);
    prisma.aiUsageLedger.aggregate.mockResolvedValue({
      _sum: { costUsd: new Decimal('3.21') },
    });
    prisma.aiUsageLedger.findMany.mockResolvedValue([
      ledgerRow('u1', '3.2'),
      ledgerRow('u2', '0.01'),
    ]);
    const res = await service.getMonthUsage(query());
    expect(res.month).toBe(CURRENT_MONTH);
    expect(res.totalSpentUsd).toBe('3.21');
    expect(res.data).toEqual([
      {
        userId: 'u1',
        email: 'u1@example.com',
        name: 'u1',
        spentUsd: '3.2',
        capUsd: '5',
      },
      {
        userId: 'u2',
        email: 'u2@example.com',
        name: 'u2',
        spentUsd: '0.01',
        capUsd: '0.2',
      },
    ]);
    expect(res.pagination).toEqual({
      page: 1,
      pageSize: 50,
      totalItems: 2,
      totalPages: 1,
    });
    const [findArgs] = (
      prisma.aiUsageLedger.findMany.mock.calls as [
        Prisma.AiUsageLedgerFindManyArgs,
      ][]
    )[0];
    expect(findArgs.where).toEqual({ periodMonth: CURRENT_MONTH });
    expect(findArgs.orderBy).toEqual([{ costUsd: 'desc' }, { userId: 'asc' }]);
  });

  it('returns capUsd null for a PAST month (historical caps are unknowable) and skips the batch lookup', async () => {
    const { service, prisma, resolveEffectiveBatch } = makeService({
      u1: '5',
    });
    prisma.aiUsageLedger.count.mockResolvedValue(1);
    prisma.aiUsageLedger.aggregate.mockResolvedValue({
      _sum: { costUsd: new Decimal('1') },
    });
    prisma.aiUsageLedger.findMany.mockResolvedValue([ledgerRow('u1', '1')]);
    const res = await service.getMonthUsage(query({ month: '2026-05' }));
    expect(res.month).toBe('2026-05');
    expect(res.data[0].capUsd).toBeNull();
    expect(resolveEffectiveBatch).not.toHaveBeenCalled();
  });

  it('an empty month yields a genuine "0" total and an empty page', async () => {
    const { service, prisma } = makeService();
    prisma.aiUsageLedger.count.mockResolvedValue(0);
    prisma.aiUsageLedger.aggregate.mockResolvedValue({
      _sum: { costUsd: null },
    });
    prisma.aiUsageLedger.findMany.mockResolvedValue([]);
    const res = await service.getMonthUsage(query());
    expect(res.totalSpentUsd).toBe('0');
    expect(res.data).toEqual([]);
    expect(res.pagination.totalPages).toBe(1);
  });
});
