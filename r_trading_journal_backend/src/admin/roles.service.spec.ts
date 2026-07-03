import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { RolesService } from './roles.service';
import { PrismaService } from '../prisma/prisma.service';

function makeService(adminEmails = '') {
  const prisma = {
    role: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    userRole: { upsert: jest.fn(), delete: jest.fn() },
    user: { findFirst: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  // $transaction runs the callback against the same mock client (the mock's
  // role/userRole delegates double as the transaction client).
  prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) =>
    cb(prisma),
  );
  const config = {
    get: jest.fn().mockReturnValue(adminEmails),
  } as unknown as ConfigService;
  const service = new RolesService(prisma as unknown as PrismaService, config);
  return { service, prisma };
}

function knownError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(code, {
    code,
    clientVersion: 'test',
  });
}

function makeTx() {
  return {
    role: { findUnique: jest.fn() },
    userRole: { upsert: jest.fn() },
  };
}

describe('RolesService', () => {
  describe('getEntitlementCatalog', () => {
    it('projects exactly { key, type, compose, default } per catalog entry — nothing more', () => {
      const { service } = makeService();
      const entries = service.getEntitlementCatalog();
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        // Sorted keys → a future EntitlementDef field can never silently
        // leak onto the wire without this assertion changing.
        expect(Object.keys(entry).sort()).toEqual([
          'compose',
          'default',
          'key',
          'type',
        ]);
      }
      const cap = entries.find((e) => e.key === 'ai.monthlyUsdCap');
      expect(cap).toEqual({
        key: 'ai.monthlyUsdCap',
        type: 'decimal',
        compose: 'max',
        default: '0.20',
      });
    });
  });

  describe('getAdminEmails', () => {
    it('returns [] when ADMIN_EMAILS is unset/empty', () => {
      expect(makeService('').service.getAdminEmails()).toEqual([]);
    });

    it('splits, trims, lowercases, and drops empty entries', () => {
      const { service } = makeService(' A@B.com , c@d.com ,');
      expect(service.getAdminEmails()).toEqual(['a@b.com', 'c@d.com']);
    });
  });

  describe('grantRoleByName', () => {
    it('returns false and does nothing when the role name does not exist', async () => {
      const { service } = makeService();
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue(null);
      const granted = await service.grantRoleByName(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'admin',
      );
      expect(granted).toBe(false);
      expect(tx.userRole.upsert).not.toHaveBeenCalled();
    });

    it('returns true and upserts (create-if-missing) when the role exists', async () => {
      const { service } = makeService();
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue({ id: 'role-admin' });
      tx.userRole.upsert.mockResolvedValue({});
      const granted = await service.grantRoleByName(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'admin',
        'admin-actor',
      );
      expect(granted).toBe(true);
      const [args] = (
        tx.userRole.upsert.mock.calls as [Prisma.UserRoleUpsertArgs][]
      )[0];
      expect(args.where).toEqual({
        userId_roleId: { userId: 'u1', roleId: 'role-admin' },
      });
      expect(args.create).toMatchObject({
        userId: 'u1',
        roleId: 'role-admin',
        assignedBy: 'admin-actor',
      });
      // create-if-missing: never reset an existing assignment.
      expect(args.update).toEqual({});
    });
  });

  describe('grantAdminIfOwnerEmail', () => {
    it('skips entirely when the email is not an owner email', async () => {
      const { service } = makeService('owner@example.com');
      const tx = makeTx();
      await service.grantAdminIfOwnerEmail(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'someone@else.com',
      );
      expect(tx.role.findUnique).not.toHaveBeenCalled();
    });

    it('grants admin (case-insensitive match) when the email is an owner email', async () => {
      const { service } = makeService('Owner@Example.com');
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue({ id: 'role-admin' });
      tx.userRole.upsert.mockResolvedValue({});
      await service.grantAdminIfOwnerEmail(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'owner@example.com',
      );
      expect(tx.role.findUnique).toHaveBeenCalledWith({
        where: { name: 'admin' },
        select: { id: true },
      });
      expect(tx.userRole.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('grantSignupRoles', () => {
    it('grants ONLY trial for a non-owner email', async () => {
      const { service } = makeService(''); // no owner emails
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue({ id: 'role-trial' });
      tx.userRole.upsert.mockResolvedValue({});
      await service.grantSignupRoles(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'newbie@example.com',
      );
      expect(tx.role.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.role.findUnique).toHaveBeenCalledWith({
        where: { name: 'trial' },
        select: { id: true },
      });
      expect(tx.userRole.upsert).toHaveBeenCalledTimes(1);
    });

    it('grants BOTH trial and admin for an owner email', async () => {
      const { service } = makeService('owner@example.com');
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue({ id: 'some-role' });
      tx.userRole.upsert.mockResolvedValue({});
      await service.grantSignupRoles(
        tx as unknown as Prisma.TransactionClient,
        'u1',
        'owner@example.com',
      );
      const names = (
        tx.role.findUnique.mock.calls as [{ where: { name: string } }][]
      ).map((c) => c[0].where.name);
      expect(names).toEqual(['trial', 'admin']);
      expect(tx.userRole.upsert).toHaveBeenCalledTimes(2);
    });

    it('does NOT throw (signup survives) when the trial role is missing', async () => {
      const { service } = makeService('');
      const tx = makeTx();
      tx.role.findUnique.mockResolvedValue(null); // trial role not seeded
      await expect(
        service.grantSignupRoles(
          tx as unknown as Prisma.TransactionClient,
          'u1',
          'newbie@example.com',
        ),
      ).resolves.toBeUndefined();
      expect(tx.userRole.upsert).not.toHaveBeenCalled();
    });
  });

  describe('createRole', () => {
    it('rejects invalid entitlements before touching the DB', async () => {
      const { service, prisma } = makeService();
      await expect(
        service.createRole({
          name: 'vip',
          entitlements: { 'totally.unknown': true },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.role.create).not.toHaveBeenCalled();
    });

    it('creates a role with validated entitlements', async () => {
      const { service, prisma } = makeService();
      prisma.role.create.mockResolvedValue({
        id: 'r1',
        name: 'vip',
        label: 'VIP',
        entitlements: { 'ai.monthlyUsdCap': '5' },
      });
      const res = await service.createRole({
        name: 'vip',
        label: 'VIP',
        entitlements: { 'ai.monthlyUsdCap': '5' },
      });
      expect(prisma.role.create).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        id: 'r1',
        name: 'vip',
        label: 'VIP',
        entitlements: { 'ai.monthlyUsdCap': '5' },
      });
    });
  });

  describe('deleteRole', () => {
    it('refuses to delete the admin role', async () => {
      const { service, prisma } = makeService();
      prisma.role.findUnique.mockResolvedValue({ name: 'admin' });
      await expect(service.deleteRole('r-admin')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.role.delete).not.toHaveBeenCalled();
    });

    it('404s when the role does not exist', async () => {
      const { service, prisma } = makeService();
      prisma.role.findUnique.mockResolvedValue(null);
      await expect(service.deleteRole('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('deletes a non-admin role', async () => {
      const { service, prisma } = makeService();
      prisma.role.findUnique.mockResolvedValue({ name: 'vip' });
      prisma.role.delete.mockResolvedValue({});
      await service.deleteRole('r-vip');
      expect(prisma.role.delete).toHaveBeenCalledWith({
        where: { id: 'r-vip' },
      });
    });
  });

  describe('promoteAdminEmails', () => {
    it('does nothing when ADMIN_EMAILS is empty', async () => {
      const { service, prisma } = makeService('');
      await service.promoteAdminEmails();
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });

    it('skips (no grant) when no user matches the owner email yet', async () => {
      const { service, prisma } = makeService('owner@example.com');
      prisma.user.findFirst.mockResolvedValue(null);
      await service.promoteAdminEmails();
      expect(prisma.userRole.upsert).not.toHaveBeenCalled();
    });

    it('grants admin to a matching existing user', async () => {
      const { service, prisma } = makeService('owner@example.com');
      prisma.user.findFirst.mockResolvedValue({
        id: 'u1',
        email: 'owner@example.com',
      });
      prisma.role.findUnique.mockResolvedValue({ id: 'role-admin' });
      prisma.userRole.upsert.mockResolvedValue({});
      await service.promoteAdminEmails();
      expect(prisma.userRole.upsert).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateRole (PUT-replace)', () => {
    it('rejects invalid entitlements before touching the DB', async () => {
      const { service, prisma } = makeService();
      await expect(
        service.updateRole('r1', { entitlements: { 'access.admin': 'yes' } }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.role.update).not.toHaveBeenCalled();
    });

    it('404s when the role id does not exist (P2025)', async () => {
      const { service, prisma } = makeService();
      prisma.role.update.mockRejectedValue(knownError('P2025'));
      await expect(
        service.updateRole('missing', { entitlements: {} }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('replaces label + entitlements (omitted label clears to null)', async () => {
      const { service, prisma } = makeService();
      prisma.role.update.mockResolvedValue({
        id: 'r1',
        name: 'vip',
        label: null,
        entitlements: {},
      });
      await service.updateRole('r1', { entitlements: {} });
      const [args] = (
        prisma.role.update.mock.calls as [Prisma.RoleUpdateArgs][]
      )[0];
      expect(args.data.label).toBeNull();
    });
  });

  describe('assignRole', () => {
    it('404s when the user does not exist', async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.role.findUnique.mockResolvedValue({ id: 'r1' });
      await expect(
        service.assignRole('missing', { roleId: 'r1' }, 'admin'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404s when the role does not exist', async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      prisma.role.findUnique.mockResolvedValue(null);
      await expect(
        service.assignRole('u1', { roleId: 'missing' }, 'admin'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects a past expiresAt (dead-on-arrival assignment)', async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      prisma.role.findUnique.mockResolvedValue({ id: 'r1' });
      await expect(
        service.assignRole(
          'u1',
          { roleId: 'r1', expiresAt: '2000-01-01T00:00:00.000Z' },
          'admin',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.userRole.upsert).not.toHaveBeenCalled();
    });

    it('upserts with a future expiry and DOES update expiresAt/assignedBy', async () => {
      const { service, prisma } = makeService();
      const grantedAt = new Date('2026-06-01T12:00:00.000Z');
      // 1st findUnique = existence check; 2nd = the post-write reload.
      prisma.user.findUnique
        .mockResolvedValueOnce({ id: 'u1' })
        .mockResolvedValueOnce({
          id: 'u1',
          email: 'a@b.com',
          name: 'a',
          roles: [
            {
              roleId: 'r1',
              createdAt: grantedAt,
              expiresAt: null,
              role: { name: 'vip', label: 'VIP' },
            },
          ],
        });
      prisma.role.findUnique.mockResolvedValue({ id: 'r1' });
      prisma.userRole.upsert.mockResolvedValue({});
      const future = '2099-01-01T00:00:00.000Z';
      const res = await service.assignRole(
        'u1',
        { roleId: 'r1', expiresAt: future },
        'adm',
      );
      const [args] = (
        prisma.userRole.upsert.mock.calls as [Prisma.UserRoleUpsertArgs][]
      )[0];
      // Unlike grantRoleByName (update: {}), an explicit admin assign DOES
      // refresh expiry + grantor.
      expect(args.update).toEqual({
        assignedBy: 'adm',
        expiresAt: new Date(future),
      });
      // The post-write reload maps the held roles (grantedAt/expiresAt as
      // ISO or null) — the same mapping every admin user response uses.
      expect(res.roles).toEqual([
        {
          roleId: 'r1',
          name: 'vip',
          label: 'VIP',
          grantedAt: grantedAt.toISOString(),
          expiresAt: null,
        },
      ]);
    });
  });
});
