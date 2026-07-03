import { Prisma } from '@prisma/client';
import { EntitlementsService } from './entitlements.service';
import { PrismaService } from '../prisma/prisma.service';

function build(
  rows: Array<{ userId?: string; role: { entitlements: unknown } }>,
) {
  // Rows default to user 'u' — the id most single-user tests resolve for.
  const findMany = jest
    .fn()
    .mockResolvedValue(rows.map((r) => ({ userId: 'u', ...r })));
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
    // resolveEffective delegates to the batch resolver (single query shape).
    expect(args.where?.userId).toEqual({ in: ['user-1'] });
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

  describe('resolveEffectiveBatch', () => {
    it('returns an empty map for an empty id list without querying', async () => {
      const { service, findMany } = build([]);
      const res = await service.resolveEffectiveBatch([]);
      expect(res.size).toBe(0);
      expect(findMany).not.toHaveBeenCalled();
    });

    it('composes per user and gives a floor entry to a user with no roles', async () => {
      const { service } = build([
        { userId: 'u1', role: { entitlements: { 'ai.monthlyUsdCap': '5' } } },
        {
          userId: 'u1',
          role: { entitlements: { 'ai.monthlyUsdCap': '100' } },
        },
        { userId: 'u2', role: { entitlements: { 'access.admin': true } } },
      ]);
      const res = await service.resolveEffectiveBatch(['u1', 'u2', 'u3']);
      expect(res.get('u1')?.get('ai.monthlyUsdCap')?.toString()).toBe('100');
      expect(res.get('u2')?.get('access.admin')).toBe(true);
      expect(res.get('u2')?.get('ai.monthlyUsdCap')?.toString()).toBe('0.2');
      // u3 holds no roles → present with floor values, never missing.
      expect(res.get('u3')?.get('ai.monthlyUsdCap')?.toString()).toBe('0.2');
      expect(res.get('u3')?.get('access.admin')).toBe(false);
    });
  });
});
