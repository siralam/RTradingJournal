import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { generateApiToken, hashApiToken } from './api-token-crypto';
import {
  ApiTokensService,
  LAST_USED_DEBOUNCE_MS,
  MAX_ACTIVE_API_TOKENS_PER_USER,
} from './api-tokens.service';

function makeService() {
  const tx = {
    apiToken: {
      count: jest.fn(),
      create: jest.fn(),
    },
  };
  const prisma = {
    apiToken: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const service = new ApiTokensService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

describe('ApiTokensService', () => {
  describe('createToken', () => {
    it('stores only the SHA-256 hash and returns plaintext once', async () => {
      const { service, tx } = makeService();
      tx.apiToken.count.mockResolvedValue(0);
      tx.apiToken.create.mockImplementation((args: Prisma.ApiTokenCreateArgs) =>
        Promise.resolve({
          id: 'tok-1',
          name: args.data.name,
          tokenPrefix: args.data.tokenPrefix,
          scopes: args.data.scopes,
          lastUsedAt: null,
          expiresAt: args.data.expiresAt ?? null,
          revokedAt: null,
          createdAt: new Date('2026-12-22T00:00:00Z'),
        }),
      );

      const created = await service.createToken('user-1', {
        name: '  antigravity-mcp  ',
        scopes: ['export:read', 'portfolio:read'],
      });

      expect(created.name).toBe('antigravity-mcp');
      expect(created.scopes).toEqual(['portfolio:read', 'export:read']);
      expect(created.plaintextToken.startsWith('rtj_')).toBe(true);
      expect(created.tokenPrefix).toBe(created.plaintextToken.slice(0, 12));

      const [createArgs] = (
        tx.apiToken.create.mock.calls as [Prisma.ApiTokenCreateArgs][]
      )[0];
      expect(createArgs.data.tokenHash).toBe(
        hashApiToken(created.plaintextToken),
      );
      expect(createArgs.data.tokenHash).not.toBe(created.plaintextToken);
      expect(createArgs.select).not.toHaveProperty('tokenHash');
    });

    it('rejects blank/oversized name, invalid/past expiry, unknown scopes, and active token cap', async () => {
      const { service, tx } = makeService();

      await expect(
        service.createToken('user-1', {
          name: '   ',
          scopes: ['portfolio:read'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createToken('user-1', {
          name: 'x'.repeat(101),
          scopes: ['portfolio:read'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createToken('user-1', {
          name: 'nan-expiry',
          scopes: ['portfolio:read'],
          expiresAt: new Date('invalid-date'),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createToken('user-1', {
          name: 'bad-expiry',
          scopes: ['portfolio:read'],
          expiresAt: new Date(Date.now() - 1000),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.createToken('user-1', {
          name: 'bad-scope',
          scopes: ['admin:root'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      tx.apiToken.count.mockResolvedValue(MAX_ACTIVE_API_TOKENS_PER_USER);
      await expect(
        service.createToken('user-1', {
          name: 'over-cap',
          scopes: ['portfolio:read'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('listTokens', () => {
    it('queries user tokens newest-first without selecting tokenHash', async () => {
      const { service, prisma } = makeService();
      prisma.apiToken.findMany.mockResolvedValue([]);

      await service.listTokens('user-1');

      const [args] = (
        prisma.apiToken.findMany.mock.calls as [Prisma.ApiTokenFindManyArgs][]
      )[0];
      expect(args.where).toEqual({ userId: 'user-1' });
      expect(args.orderBy).toEqual({ createdAt: 'desc' });
      expect(args.select).not.toHaveProperty('tokenHash');
    });
  });

  describe('validateToken', () => {
    it('rejects malformed tokens without touching Prisma', async () => {
      const { service, prisma } = makeService();
      expect(await service.validateToken('rtj_nothex')).toBeNull();
      expect(prisma.apiToken.findUnique).not.toHaveBeenCalled();
    });

    it('returns null for missing, revoked, or expired tokens and returns user+token when valid', async () => {
      const { service, prisma } = makeService();
      const generated = generateApiToken();
      const user = { id: 'u1', email: 'owner@example.com' };
      const baseRow = {
        id: 't1',
        userId: 'u1',
        name: 'mcp',
        tokenPrefix: generated.tokenPrefix,
        tokenHash: generated.tokenHash,
        scopes: ['portfolio:read'],
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        user,
      };

      prisma.apiToken.findUnique.mockResolvedValueOnce(null);
      expect(await service.validateToken(generated.plaintextToken)).toBeNull();

      prisma.apiToken.findUnique.mockResolvedValueOnce({
        ...baseRow,
        revokedAt: new Date('2026-12-20T00:00:00Z'),
      });
      expect(await service.validateToken(generated.plaintextToken)).toBeNull();

      prisma.apiToken.findUnique.mockResolvedValueOnce({
        ...baseRow,
        expiresAt: new Date(Date.now() - 1000),
      });
      expect(await service.validateToken(generated.plaintextToken)).toBeNull();

      prisma.apiToken.findUnique.mockResolvedValueOnce({
        ...baseRow,
        expiresAt: new Date(Date.now() + 60_000),
      });
      const valid = await service.validateToken(generated.plaintextToken);
      expect(valid?.user).toEqual(user);
      expect(valid?.token.id).toBe('t1');
    });
  });

  describe('revokeToken, revokeTokenByPrefix & revokeAllForUser', () => {
    it('returns 404 when revoking another user or missing token', async () => {
      const { service, prisma } = makeService();
      prisma.apiToken.findFirst.mockResolvedValue(null);
      await expect(service.revokeToken('u1', 'missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('is idempotent on an already-revoked token without issuing a write', async () => {
      const { service, prisma } = makeService();
      const revokedAt = new Date('2026-12-20T00:00:00Z');
      const existing = {
        id: 't1',
        name: 'mcp',
        tokenPrefix: 'rtj_abcd1234',
        scopes: ['portfolio:read'],
        lastUsedAt: null,
        expiresAt: null,
        revokedAt,
        createdAt: new Date('2026-12-01T00:00:00Z'),
      };
      prisma.apiToken.findFirst.mockResolvedValueOnce(existing);

      const res = await service.revokeToken('u1', 't1');
      expect(res.revokedAt).toEqual(revokedAt);
      expect(prisma.apiToken.updateMany).not.toHaveBeenCalled();
    });

    it('constrains revocation write to revokedAt: null so concurrent revocations keep first timestamp', async () => {
      const { service, prisma } = makeService();
      const active = {
        id: 't1',
        name: 'mcp',
        tokenPrefix: 'rtj_abcd1234',
        scopes: ['portfolio:read'],
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
      };
      const revoked = { ...active, revokedAt: new Date() };
      prisma.apiToken.findFirst
        .mockResolvedValueOnce(active)
        .mockResolvedValueOnce(revoked);
      prisma.apiToken.updateMany.mockResolvedValueOnce({ count: 1 });

      const res = await service.revokeToken('u1', 't1');
      expect(res.revokedAt).toBeInstanceOf(Date);
      const [updateArgs] = (
        prisma.apiToken.updateMany.mock.calls as [
          Prisma.ApiTokenUpdateManyArgs,
        ][]
      )[0];
      expect(updateArgs.where).toEqual({
        id: 't1',
        userId: 'u1',
        revokedAt: null,
      });
    });

    it('validates prefix length bounds, filters active non-expired tokens, and revokes unique match', async () => {
      const { service, prisma } = makeService();

      await expect(
        service.revokeTokenByPrefix('u1', 'rtj_'),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        service.revokeTokenByPrefix('u1', 'rtj_1234567890'),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.apiToken.findMany.mockResolvedValueOnce([]);
      await expect(
        service.revokeTokenByPrefix('u1', 'rtj_abcd1234'),
      ).rejects.toBeInstanceOf(NotFoundException);

      const [findArgs] = (
        prisma.apiToken.findMany.mock.calls as [Prisma.ApiTokenFindManyArgs][]
      )[0];
      expect(findArgs.where).toMatchObject({
        userId: 'u1',
        revokedAt: null,
        tokenPrefix: { startsWith: 'rtj_abcd1234' },
      });
      expect(findArgs.where?.OR).toBeDefined();

      prisma.apiToken.findMany.mockResolvedValueOnce([
        { id: 't1' },
        { id: 't2' },
      ]);
      await expect(
        service.revokeTokenByPrefix('u1', 'rtj_abcd'),
      ).rejects.toBeInstanceOf(BadRequestException);

      const active = {
        id: 't1',
        name: 'mcp',
        tokenPrefix: 'rtj_abcd1234',
        scopes: ['portfolio:read'],
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
        createdAt: new Date(),
      };
      prisma.apiToken.findMany.mockResolvedValueOnce([{ id: 't1' }]);
      prisma.apiToken.findFirst
        .mockResolvedValueOnce(active)
        .mockResolvedValueOnce({ ...active, revokedAt: new Date() });
      prisma.apiToken.updateMany.mockResolvedValueOnce({ count: 1 });

      const revoked = await service.revokeTokenByPrefix('u1', 'rtj_abcd');
      expect(revoked.id).toBe('t1');
      expect(revoked.revokedAt).toBeInstanceOf(Date);
    });

    it('revokeAllForUser revokes only active tokens and returns count', async () => {
      const { service, prisma } = makeService();
      prisma.apiToken.updateMany.mockResolvedValueOnce({ count: 3 });

      expect(await service.revokeAllForUser('u1')).toBe(3);
      const [args] = (
        prisma.apiToken.updateMany.mock.calls as [
          Prisma.ApiTokenUpdateManyArgs,
        ][]
      )[0];
      expect(args.where).toEqual({ userId: 'u1', revokedAt: null });
      expect(args.data.revokedAt).toBeInstanceOf(Date);
    });
  });

  describe('recordLastUsed', () => {
    it('skips DB write inside debounce window, writes when null or stale, and swallows DB errors', async () => {
      const { service, prisma } = makeService();
      prisma.apiToken.updateMany.mockResolvedValue({ count: 1 });

      service.recordLastUsed('t1', new Date(Date.now() - 5_000));
      expect(prisma.apiToken.updateMany).not.toHaveBeenCalled();

      service.recordLastUsed('t1', null);
      service.recordLastUsed(
        't1',
        new Date(Date.now() - LAST_USED_DEBOUNCE_MS - 1_000),
      );
      expect(prisma.apiToken.updateMany).toHaveBeenCalledTimes(2);
      const [args] = (
        prisma.apiToken.updateMany.mock.calls as [
          Prisma.ApiTokenUpdateManyArgs,
        ][]
      )[0];
      expect(args.where?.id).toBe('t1');
      const orClauses = args.where?.OR as
        | { lastUsedAt: null | { lt: Date } }[]
        | undefined;
      expect(orClauses).toHaveLength(2);
      expect(orClauses?.[0]).toEqual({ lastUsedAt: null });
      expect((orClauses?.[1]?.lastUsedAt as { lt: Date }).lt).toBeInstanceOf(
        Date,
      );

      prisma.apiToken.updateMany.mockRejectedValueOnce(new Error('db blip'));
      service.recordLastUsed('t1', null);
      // Allow the floating promise rejection handler to flush without throwing.
      await new Promise((resolve) => setImmediate(resolve));
    });
  });
});
