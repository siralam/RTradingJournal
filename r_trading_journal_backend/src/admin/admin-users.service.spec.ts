import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AdminUsersService } from './admin-users.service';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { AdminUsersQueryDto } from './dto/admin-users-query.dto';
import { Decimal } from '../common/decimal';

function makeService() {
  const prisma = {
    user: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    trustedDevice: { updateMany: jest.fn() },
    apiToken: { updateMany: jest.fn() },
    aiUsageLedger: { deleteMany: jest.fn() },
    // Array form: resolves the already-constructed operation promises.
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const entitlements = {
    getAiMonthlyCapUsd: jest.fn().mockResolvedValue(new Decimal('1')),
  };
  const aiUsage = {
    getCurrentMonthSpendUsd: jest.fn().mockResolvedValue(new Decimal(0)),
    periodMonth: jest.fn().mockReturnValue('2026-07'),
  };
  const service = new AdminUsersService(
    prisma as unknown as PrismaService,
    entitlements as unknown as EntitlementsService,
    aiUsage as unknown as AiUsageService,
  );
  return { service, prisma, entitlements, aiUsage };
}

function query(
  overrides: Partial<AdminUsersQueryDto> = {},
): AdminUsersQueryDto {
  return { page: 1, pageSize: 50, ...overrides };
}

const GRANTED_AT = new Date('2026-06-20T00:00:00.000Z');

function userRow() {
  return {
    id: 'u1',
    email: 'a@b.com',
    name: 'a',
    createdAt: new Date('2026-06-01T00:00:00.000Z'),
    roles: [
      {
        roleId: 'r1',
        createdAt: GRANTED_AT,
        expiresAt: null,
        role: { name: 'trial', label: 'Trial' },
      },
    ],
  };
}

describe('AdminUsersService.listUsers', () => {
  it('returns mapped rows + pagination metadata', async () => {
    const { service, prisma } = makeService();
    prisma.user.count.mockResolvedValue(101);
    prisma.user.findMany.mockResolvedValue([userRow()]);
    const res = await service.listUsers(query({ page: 2, pageSize: 50 }));
    expect(res.pagination).toEqual({
      page: 2,
      pageSize: 50,
      totalItems: 101,
      totalPages: 3,
    });
    expect(res.data).toEqual([
      {
        id: 'u1',
        email: 'a@b.com',
        name: 'a',
        createdAt: '2026-06-01T00:00:00.000Z',
        roles: [
          {
            roleId: 'r1',
            name: 'trial',
            label: 'Trial',
            grantedAt: GRANTED_AT.toISOString(),
            expiresAt: null,
          },
        ],
      },
    ]);
    const [findArgs] = (
      prisma.user.findMany.mock.calls as [Prisma.UserFindManyArgs][]
    )[0];
    expect(findArgs.skip).toBe(50);
    expect(findArgs.take).toBe(50);
    expect(findArgs.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('applies the search filter to email AND name (insensitive) on both queries', async () => {
    const { service, prisma } = makeService();
    prisma.user.count.mockResolvedValue(0);
    prisma.user.findMany.mockResolvedValue([]);
    await service.listUsers(query({ search: 'ali' }));
    const expectedWhere = {
      OR: [
        { email: { contains: 'ali', mode: 'insensitive' } },
        { name: { contains: 'ali', mode: 'insensitive' } },
      ],
    };
    const [countArgs] = (
      prisma.user.count.mock.calls as [Prisma.UserCountArgs][]
    )[0];
    const [findArgs] = (
      prisma.user.findMany.mock.calls as [Prisma.UserFindManyArgs][]
    )[0];
    expect(countArgs.where).toEqual(expectedWhere);
    expect(findArgs.where).toEqual(expectedWhere);
  });

  it('floors totalPages at 1 when there are no users', async () => {
    const { service, prisma } = makeService();
    prisma.user.count.mockResolvedValue(0);
    prisma.user.findMany.mockResolvedValue([]);
    const res = await service.listUsers(query());
    expect(res.pagination.totalPages).toBe(1);
    expect(res.data).toEqual([]);
  });
});

describe('AdminUsersService.getUserDetail', () => {
  function detailRow(overrides: Record<string, unknown> = {}) {
    return {
      ...userRow(),
      password: 'bcrypt-hash',
      lockedUntil: null,
      identities: [{ provider: 'google' }],
      ...overrides,
    };
  }

  it('404s when the user does not exist', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.getUserDetail('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('maps account + providers + roles + AI usage; never exposes the hash', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(detailRow());
    const res = await service.getUserDetail('u1');
    expect(res.hasPassword).toBe(true);
    expect(res.identityProviders).toEqual(['google']);
    expect(res.lockedUntil).toBeNull();
    expect(res.aiUsage).toEqual({
      periodMonth: '2026-07',
      spentUsd: '0',
      capUsd: '1',
    });
    // The DTO must not carry the password column in any form.
    expect(JSON.stringify(res)).not.toContain('bcrypt-hash');
  });

  it('hasPassword=false for a federated-only account', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(detailRow({ password: null }));
    const res = await service.getUserDetail('u1');
    expect(res.hasPassword).toBe(false);
  });

  it('exposes a raw lockedUntil instant when set', async () => {
    const { service, prisma } = makeService();
    const lockedUntil = new Date('2026-07-04T00:01:00.000Z');
    prisma.user.findUnique.mockResolvedValue(detailRow({ lockedUntil }));
    const res = await service.getUserDetail('u1');
    expect(res.lockedUntil).toBe(lockedUntil.toISOString());
  });

  it('derives trialEndsAt = trial grant + 14 days (mirrors TrialExpiryService)', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(detailRow());
    const res = await service.getUserDetail('u1');
    expect(res.trialEndsAt).toBe('2026-07-04T00:00:00.000Z');
  });

  it('trialEndsAt is null when the user holds no trial role', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue(
      detailRow({
        roles: [
          {
            roleId: 'r2',
            createdAt: GRANTED_AT,
            expiresAt: null,
            role: { name: 'vip', label: 'VIP' },
          },
        ],
      }),
    );
    const res = await service.getUserDetail('u1');
    expect(res.trialEndsAt).toBeNull();
  });
});

function p2025(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('P2025', {
    code: 'P2025',
    clientVersion: 'test',
  });
}

describe('AdminUsersService remediation actions', () => {
  describe('unlockUser', () => {
    it('clears lockedUntil AND the failed-attempt counter', async () => {
      const { service, prisma } = makeService();
      prisma.user.update.mockResolvedValue({});
      await service.unlockUser('u1');
      const [args] = (
        prisma.user.update.mock.calls as [Prisma.UserUpdateArgs][]
      )[0];
      expect(args.where).toEqual({ id: 'u1' });
      expect(args.data).toEqual({ lockedUntil: null, failedLoginAttempts: 0 });
    });

    it('404s on an unknown user (P2025)', async () => {
      const { service, prisma } = makeService();
      prisma.user.update.mockRejectedValue(p2025());
      await expect(service.unlockUser('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('signOutAllSessions', () => {
    it('bumps sessionsRevokedAt AND revokes active trusted devices and API tokens with the SAME instant', async () => {
      const { service, prisma } = makeService();
      prisma.user.update.mockResolvedValue({});
      prisma.trustedDevice.updateMany.mockResolvedValue({ count: 2 });
      prisma.apiToken.updateMany.mockResolvedValue({ count: 1 });
      await service.signOutAllSessions('u1');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const [updateArgs] = (
        prisma.user.update.mock.calls as [Prisma.UserUpdateArgs][]
      )[0];
      const [revokeArgs] = (
        prisma.trustedDevice.updateMany.mock.calls as [
          Prisma.TrustedDeviceUpdateManyArgs,
        ][]
      )[0];
      const [revokeApiTokenArgs] = (
        prisma.apiToken.updateMany.mock.calls as [
          Prisma.ApiTokenUpdateManyArgs,
        ][]
      )[0];
      expect(updateArgs.where).toEqual({ id: 'u1' });
      const watermark = updateArgs.data.sessionsRevokedAt;
      expect(watermark).toBeInstanceOf(Date);
      // Only ACTIVE devices and tokens are touched (already-revoked rows keep their instant).
      expect(revokeArgs.where).toEqual({ userId: 'u1', revokedAt: null });
      expect(revokeArgs.data).toEqual({ revokedAt: watermark });
      expect(revokeApiTokenArgs.where).toEqual({
        userId: 'u1',
        revokedAt: null,
      });
      expect(revokeApiTokenArgs.data).toEqual({ revokedAt: watermark });
    });

    it('404s on an unknown user (P2025 from the update)', async () => {
      const { service, prisma } = makeService();
      prisma.user.update.mockRejectedValue(p2025());
      prisma.trustedDevice.updateMany.mockResolvedValue({ count: 0 });
      prisma.apiToken.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.signOutAllSessions('missing'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('resetAiUsage', () => {
    it('deletes ONLY the current-month ledger row', async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      prisma.aiUsageLedger.deleteMany.mockResolvedValue({ count: 1 });
      await service.resetAiUsage('u1');
      const [args] = (
        prisma.aiUsageLedger.deleteMany.mock.calls as [
          Prisma.AiUsageLedgerDeleteManyArgs,
        ][]
      )[0];
      expect(args.where).toEqual({ userId: 'u1', periodMonth: '2026-07' });
    });

    it('404s on an unknown user without touching the ledger', async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.resetAiUsage('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.aiUsageLedger.deleteMany).not.toHaveBeenCalled();
    });
  });
});
