import { Test, TestingModule } from '@nestjs/testing';
import { createHash } from 'crypto';
import { TrustedDeviceService } from './trusted-device.service';
import { PrismaService } from '../../prisma/prisma.service';

const sha256 = (s: string): string =>
  createHash('sha256').update(s).digest('hex');

describe('TrustedDeviceService', () => {
  let service: TrustedDeviceService;

  const mockPrisma = {
    trustedDevice: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrustedDeviceService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<TrustedDeviceService>(TrustedDeviceService);
  });

  describe('mint', () => {
    it('persists a hashed token with 90-day expiry and returns `<id>.<rawToken>`', async () => {
      mockPrisma.trustedDevice.create.mockImplementation(
        ({ data }: { data: { tokenHash: string; expiresAt: Date } }) =>
          Promise.resolve({ id: 'device-uuid', ...data }),
      );

      const before = Date.now();
      const cookie = await service.mint('user-1', 'Mozilla/5.0 …');
      const after = Date.now();

      const [deviceId, rawToken] = cookie.split('.');
      expect(deviceId).toBe('device-uuid');
      expect(rawToken).toMatch(/^[A-Za-z0-9_-]+$/); // base64url
      expect(rawToken.length).toBeGreaterThanOrEqual(40); // 32 bytes → 43 chars

      const createCalls = mockPrisma.trustedDevice.create.mock.calls as [
        {
          data: {
            tokenHash: string;
            expiresAt: Date;
            userAgent: string | null;
          };
        },
      ][];
      const createArg = createCalls[0][0];
      expect(createArg.data.tokenHash).toBe(sha256(rawToken));
      expect(createArg.data.userAgent).toBe('Mozilla/5.0 …');

      // expiresAt ≈ now + 90 days (tolerate 1s drift for test runtime).
      const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
      const expiresMs = createArg.data.expiresAt.getTime();
      expect(expiresMs).toBeGreaterThanOrEqual(before + ninetyDaysMs - 1000);
      expect(expiresMs).toBeLessThanOrEqual(after + ninetyDaysMs + 1000);
    });

    it('stores userAgent as null when not provided', async () => {
      mockPrisma.trustedDevice.create.mockResolvedValue({ id: 'device-uuid' });
      await service.mint('user-1');
      const createCalls = mockPrisma.trustedDevice.create.mock.calls as [
        { data: { userAgent: string | null } },
      ][];
      expect(createCalls[0][0].data.userAgent).toBeNull();
    });
  });

  describe('validate', () => {
    const validRawToken = 'a'.repeat(43);
    const validHash = sha256(validRawToken);
    const futureDate = new Date(Date.now() + 60 * 60 * 1000);
    const pastDate = new Date(Date.now() - 60 * 60 * 1000);

    const validRow = {
      id: 'device-uuid',
      userId: 'user-1',
      tokenHash: validHash,
      revokedAt: null,
      expiresAt: futureDate,
      lastUsedAt: new Date(),
      createdAt: new Date(),
      userAgent: null,
    };

    it.each([
      ['empty', ''],
      ['null', null],
      ['undefined', undefined],
      ['no separator', 'just-some-blob'],
      ['only separator', '.'],
      ['empty token half', 'device-uuid.'],
      ['empty id half', '.token-value'],
    ])('returns null for malformed cookie (%s)', async (_label, value) => {
      const result = await service.validate(value, 'user-1');
      expect(result).toBeNull();
      expect(mockPrisma.trustedDevice.findUnique).not.toHaveBeenCalled();
    });

    it('returns null when the device id is unknown', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue(null);
      const result = await service.validate(
        `unknown-id.${validRawToken}`,
        'user-1',
      );
      expect(result).toBeNull();
      expect(mockPrisma.trustedDevice.update).not.toHaveBeenCalled();
    });

    it('returns null when the device is revoked', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue({
        ...validRow,
        revokedAt: new Date(),
      });
      const result = await service.validate(
        `device-uuid.${validRawToken}`,
        'user-1',
      );
      expect(result).toBeNull();
    });

    it('returns null when the device is expired', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue({
        ...validRow,
        expiresAt: pastDate,
      });
      const result = await service.validate(
        `device-uuid.${validRawToken}`,
        'user-1',
      );
      expect(result).toBeNull();
    });

    it('returns null when userId does not match (and does not delete the row)', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue(validRow);
      const result = await service.validate(
        `device-uuid.${validRawToken}`,
        'different-user',
      );
      expect(result).toBeNull();
      expect(mockPrisma.trustedDevice.update).not.toHaveBeenCalled();
      expect(mockPrisma.trustedDevice.updateMany).not.toHaveBeenCalled();
    });

    it('returns null when the token hash does not match', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue(validRow);
      const result = await service.validate(
        `device-uuid.${'b'.repeat(43)}`,
        'user-1',
      );
      expect(result).toBeNull();
    });

    it('returns the row and slides expiresAt + lastUsedAt forward on success', async () => {
      mockPrisma.trustedDevice.findUnique.mockResolvedValue(validRow);
      mockPrisma.trustedDevice.update.mockImplementation(
        ({ data }: { data: { expiresAt: Date; lastUsedAt: Date } }) =>
          Promise.resolve({ ...validRow, ...data }),
      );

      const before = Date.now();
      const result = await service.validate(
        `device-uuid.${validRawToken}`,
        'user-1',
      );
      const after = Date.now();

      expect(result).not.toBeNull();
      const updateCalls = mockPrisma.trustedDevice.update.mock.calls as [
        {
          where: { id: string };
          data: { expiresAt: Date; lastUsedAt: Date };
        },
      ][];
      const updateArg = updateCalls[0][0];
      expect(updateArg.where.id).toBe('device-uuid');

      const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
      const expiresMs = updateArg.data.expiresAt.getTime();
      expect(expiresMs).toBeGreaterThanOrEqual(before + ninetyDaysMs - 1000);
      expect(expiresMs).toBeLessThanOrEqual(after + ninetyDaysMs + 1000);

      const lastUsedMs = updateArg.data.lastUsedAt.getTime();
      expect(lastUsedMs).toBeGreaterThanOrEqual(before - 1000);
      expect(lastUsedMs).toBeLessThanOrEqual(after + 1000);
    });

    it('returns the device (un-slid) when the slide-update throws — slide is best-effort', async () => {
      // A transient DB error on the slide should NOT kill a legitimate
      // session. The hash already verified, so we know the cookie is
      // valid; failing the slide just means the TTL doesn't get
      // extended this time around. The caller proceeds as if the cookie
      // were valid — exactly what a returning trusted user expects.
      const persisted = {
        id: 'device-uuid',
        userId: 'user-1',
        tokenHash: sha256('raw-token'),
        revokedAt: null,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        lastUsedAt: new Date(),
        createdAt: new Date(),
        userAgent: null,
      };
      mockPrisma.trustedDevice.findUnique.mockResolvedValue(persisted);
      mockPrisma.trustedDevice.update.mockRejectedValue(
        new Error('connection reset'),
      );

      const validated = await service.validate(
        `device-uuid.raw-token`,
        'user-1',
      );

      // Caller still gets a non-null device — the fast-path proceeds.
      expect(validated).not.toBeNull();
      expect(validated?.id).toBe('device-uuid');
    });
  });

  describe('mint → validate round-trip', () => {
    // Without this, a refactor that diverges the hashing scheme inside
    // mint vs validate would slip past every other test (which use a
    // hand-built fixture row).
    it('a freshly minted cookie validates against the same user', async () => {
      // `revokedAt: null` mirrors what Postgres returns for an unset
      // nullable column — without it the test sees `undefined` and the
      // strict `!== null` check inside validate() rejects the row.
      const persisted: Record<string, unknown> = { revokedAt: null };
      mockPrisma.trustedDevice.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(persisted, { id: 'device-uuid', ...data });
          return Promise.resolve(persisted);
        },
      );
      mockPrisma.trustedDevice.findUnique.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === persisted.id ? persisted : null),
      );
      mockPrisma.trustedDevice.update.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(persisted, data);
          return Promise.resolve(persisted);
        },
      );

      const cookie = await service.mint('user-1', 'Mozilla/5.0');
      const validated = await service.validate(cookie, 'user-1');

      expect(validated).not.toBeNull();
      expect(validated?.userId).toBe('user-1');
    });

    it('a freshly minted cookie does NOT validate against a different user', async () => {
      // `revokedAt: null` mirrors what Postgres returns for an unset
      // nullable column — without it the test sees `undefined` and the
      // strict `!== null` check inside validate() rejects the row.
      const persisted: Record<string, unknown> = { revokedAt: null };
      mockPrisma.trustedDevice.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(persisted, { id: 'device-uuid', ...data });
          return Promise.resolve(persisted);
        },
      );
      mockPrisma.trustedDevice.findUnique.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === persisted.id ? persisted : null),
      );

      const cookie = await service.mint('user-1');
      const validated = await service.validate(cookie, 'other-user');

      expect(validated).toBeNull();
      expect(mockPrisma.trustedDevice.update).not.toHaveBeenCalled();
    });
  });

  describe('revoke', () => {
    it('soft-revokes by setting revokedAt and skipping already-revoked rows', async () => {
      mockPrisma.trustedDevice.updateMany.mockResolvedValue({ count: 1 });
      await service.revoke('device-uuid');
      const updateManyCalls = mockPrisma.trustedDevice.updateMany.mock
        .calls as [
        {
          where: { id: string; revokedAt: null };
          data: { revokedAt: Date };
        },
      ][];
      const arg = updateManyCalls[0][0];
      expect(arg.where).toEqual({ id: 'device-uuid', revokedAt: null });
      expect(arg.data.revokedAt).toBeInstanceOf(Date);
    });
  });
});
