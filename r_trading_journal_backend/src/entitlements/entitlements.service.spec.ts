import { Prisma } from '@prisma/client';
import { EntitlementsService } from './entitlements.service';
import { PrismaService } from '../prisma/prisma.service';

function build(rows: Array<{ role: { entitlements: unknown } }>) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const prisma = {
    userRole: { findMany },
  } as unknown as PrismaService;
  return { service: new EntitlementsService(prisma), findMany };
}

describe('EntitlementsService', () => {
  it('queries only non-expired roles for the user (null OR future expiry)', async () => {
    const { service, findMany } = build([]);
    await service.resolveEffective('user-1');

    expect(findMany).toHaveBeenCalledTimes(1);
    const calls = findMany.mock.calls as [Prisma.UserRoleFindManyArgs][];
    const args = calls[0][0];
    expect(args.where?.userId).toBe('user-1');
    // The expiry filter: a row with null expiresAt (never expires) OR an expiry
    // strictly in the future. `gt` (not `gte`) means an expiry exactly equal to
    // now is already expired.
    const or = args.where?.OR as Array<Record<string, unknown>>;
    expect(or[0]).toEqual({ expiresAt: null });
    expect((or[1].expiresAt as { gt: unknown }).gt).toBeInstanceOf(Date);
  });

  it('falls back to the default floor when the user holds no roles', async () => {
    const { service } = build([]);
    expect((await service.getAiMonthlyCapUsd('u')).toString()).toBe('0.2');
    expect(await service.hasAdminAccess('u')).toBe(false);
  });

  it('composes the cap as the max across the held roles', async () => {
    const { service } = build([
      { role: { entitlements: { 'ai.monthlyUsdCap': '5' } } },
      { role: { entitlements: { 'ai.monthlyUsdCap': '100' } } },
    ]);
    expect((await service.getAiMonthlyCapUsd('u')).toString()).toBe('100');
  });

  it('grants admin access when any held role sets access.admin', async () => {
    const { service } = build([
      { role: { entitlements: {} } },
      { role: { entitlements: { 'access.admin': true } } },
    ]);
    expect(await service.hasAdminAccess('u')).toBe(true);
  });

  it('treats a JSON-null role entitlements blob as empty (defensive)', async () => {
    const { service } = build([{ role: { entitlements: null } }]);
    expect((await service.getAiMonthlyCapUsd('u')).toString()).toBe('0.2');
    expect(await service.hasAdminAccess('u')).toBe(false);
  });
});
