import { Test, TestingModule } from '@nestjs/testing';
import * as bcrypt from 'bcrypt';
import { Prisma, type EmailVerificationCode } from '@prisma/client';
import { EmailOtpService } from './email-otp.service';
import { PrismaService } from '../../prisma/prisma.service';

type ActiveCodeOverrides = Partial<EmailVerificationCode>;

/**
 * Build an EmailVerificationCode row with sane defaults. Tests override
 * only the fields that matter to the case they're exercising.
 */
const buildCode = (
  overrides: ActiveCodeOverrides = {},
): EmailVerificationCode => {
  const now = new Date();
  return {
    id: 'code-id-1',
    emailLowercase: 'user@example.com',
    codeHash: '$2b$10$placeholder',
    expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
    attempts: 0,
    lockedUntil: null,
    lastSentAt: new Date(now.getTime() - 60 * 1000),
    consumedAt: null,
    createdAt: new Date(now.getTime() - 60 * 1000),
    ...overrides,
  };
};

describe('EmailOtpService', () => {
  let service: EmailOtpService;

  const mockPrisma = {
    emailVerificationCode: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    // Wire $transaction to execute the promises like the real driver does.
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(
      async (ops: Promise<unknown>[]) => Promise.all(ops),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailOtpService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<EmailOtpService>(EmailOtpService);
  });

  describe('start', () => {
    it('issues a 6-digit code, bcrypt-hashes it, and persists with 10-minute TTL', async () => {
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(null);
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 0,
      });
      mockPrisma.emailVerificationCode.create.mockResolvedValue({});

      const before = Date.now();
      const result = await service.start('user@example.com');
      const after = Date.now();

      expect(result.status).toBe('sent');
      if (result.status !== 'sent') throw new Error('unreachable');
      expect(result.code).toMatch(/^\d{6}$/);

      const tenMinutesMs = 10 * 60 * 1000;
      expect(result.expiresAt.getTime()).toBeGreaterThanOrEqual(
        before + tenMinutesMs - 1000,
      );
      expect(result.expiresAt.getTime()).toBeLessThanOrEqual(
        after + tenMinutesMs + 1000,
      );

      const createCalls = mockPrisma.emailVerificationCode.create.mock
        .calls as [Prisma.EmailVerificationCodeCreateArgs][];
      const createArg = createCalls[0][0];
      const stored = createArg.data as {
        emailLowercase: string;
        codeHash: string;
      };
      expect(stored.emailLowercase).toBe('user@example.com');
      // bcrypt verify confirms the raw code corresponds to the stored hash.
      await expect(bcrypt.compare(result.code, stored.codeHash)).resolves.toBe(
        true,
      );
      // Invariant guard: OTP codes deliberately stay at cost 10,
      // NOT the shared password BCRYPT_COST (12) — the code is defended
      // by the 5-attempt lock + 10-minute TTL, and the unauthenticated
      // OTP endpoints' per-IP CPU (denial-of-wallet) budgets in
      // auth.controller.ts are calibrated to ~60ms per bcrypt op. If
      // this fails, someone "unified" the constants — read bcrypt.constants.ts first.
      expect(bcrypt.getRounds(stored.codeHash)).toBe(10);
    });

    it('supersedes any prior active code in the same transaction', async () => {
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(null);
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrisma.emailVerificationCode.create.mockResolvedValue({});

      await service.start('user@example.com');

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      const updateCalls = mockPrisma.emailVerificationCode.updateMany.mock
        .calls as [Prisma.EmailVerificationCodeUpdateManyArgs][];
      const updateArg = updateCalls[0][0];
      expect(updateArg.where).toMatchObject({
        emailLowercase: 'user@example.com',
        consumedAt: null,
      });
    });

    it('returns cooldown when lastSentAt is within 30 seconds', async () => {
      const justSent = new Date(Date.now() - 5 * 1000); // 5s ago
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({ lastSentAt: justSent }),
      );

      const result = await service.start('user@example.com');

      expect(result.status).toBe('cooldown');
      if (result.status !== 'cooldown') throw new Error('unreachable');
      expect(result.retryAfterMs).toBeGreaterThan(20 * 1000);
      expect(result.retryAfterMs).toBeLessThanOrEqual(30 * 1000);
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockPrisma.emailVerificationCode.create).not.toHaveBeenCalled();
    });

    it('issues a new code when the prior send is older than 30 seconds', async () => {
      const old = new Date(Date.now() - 60 * 1000); // 60s ago
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({ lastSentAt: old }),
      );
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrisma.emailVerificationCode.create.mockResolvedValue({});

      const result = await service.start('user@example.com');

      expect(result.status).toBe('sent');
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses with locked when the latest row is within its lockedUntil window', async () => {
      const lockedUntil = new Date(Date.now() + 30 * 1000);
      // Locked rows also have consumedAt set — gate must still kick in.
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({
          lockedUntil,
          consumedAt: new Date(Date.now() - 5 * 1000),
        }),
      );

      const result = await service.start('user@example.com');

      expect(result).toEqual({ status: 'locked', lockedUntil });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('proceeds after the lock window expires', async () => {
      const lockedUntil = new Date(Date.now() - 5 * 1000); // 5s in the past
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({
          lockedUntil,
          consumedAt: new Date(Date.now() - 65 * 1000),
        }),
      );
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 0,
      });
      mockPrisma.emailVerificationCode.create.mockResolvedValue({});

      const result = await service.start('user@example.com');

      expect(result.status).toBe('sent');
    });

    it('surfaces a P2002 partial-unique collision as a cooldown', async () => {
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(null);
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 0,
      });
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'unique constraint',
        { code: 'P2002', clientVersion: 'test' },
      );
      mockPrisma.$transaction.mockRejectedValueOnce(p2002);

      const result = await service.start('user@example.com');

      expect(result).toEqual({
        status: 'cooldown',
        retryAfterMs: 30 * 1000,
      });
    });
  });

  describe('verify', () => {
    it('returns NOT_FOUND when no active code exists', async () => {
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(null);

      const result = await service.verify('user@example.com', '123456');

      expect(result).toEqual({ ok: false, reason: 'NOT_FOUND' });
      expect(mockPrisma.emailVerificationCode.update).not.toHaveBeenCalled();
    });

    it('returns LOCKED when the active row has a future lockedUntil', async () => {
      const lockedUntil = new Date(Date.now() + 30 * 1000);
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({ lockedUntil }),
      );

      const result = await service.verify('user@example.com', '123456');

      expect(result).toEqual({ ok: false, reason: 'LOCKED', lockedUntil });
      expect(mockPrisma.emailVerificationCode.update).not.toHaveBeenCalled();
    });

    it('returns EXPIRED when the active row is past its expiresAt', async () => {
      const expired = new Date(Date.now() - 1000);
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(
        buildCode({ expiresAt: expired }),
      );

      const result = await service.verify('user@example.com', '123456');

      expect(result).toEqual({ ok: false, reason: 'EXPIRED' });
      expect(mockPrisma.emailVerificationCode.update).not.toHaveBeenCalled();
    });

    it('marks the row consumed and returns ok on a correct code', async () => {
      const codeHash = await bcrypt.hash('654321', 4); // cost 4 for test speed
      const row = buildCode({ codeHash });
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(row);
      mockPrisma.emailVerificationCode.update.mockResolvedValue({
        ...row,
        consumedAt: new Date(),
      });

      const result = await service.verify('user@example.com', '654321');

      expect(result).toEqual({ ok: true });
      const updateCalls = mockPrisma.emailVerificationCode.update.mock
        .calls as [Prisma.EmailVerificationCodeUpdateArgs][];
      const updateArg = updateCalls[0][0];
      expect(updateArg.where).toEqual({ id: row.id });
      const data = updateArg.data as { consumedAt: Date };
      expect(data.consumedAt).toBeInstanceOf(Date);
    });

    it('increments attempts and returns INVALID with attemptsLeft on a wrong code', async () => {
      const codeHash = await bcrypt.hash('111111', 4);
      const row = buildCode({ codeHash, attempts: 2 });
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(row);
      mockPrisma.emailVerificationCode.update.mockResolvedValue({
        ...row,
        attempts: 3,
      });

      const result = await service.verify('user@example.com', '999999');

      // attemptsLeft = MAX(5) - new(3) = 2
      expect(result).toEqual({
        ok: false,
        reason: 'INVALID',
        attemptsLeft: 2,
      });
      const updateCalls = mockPrisma.emailVerificationCode.update.mock
        .calls as [Prisma.EmailVerificationCodeUpdateArgs][];
      const data = updateCalls[0][0].data as { attempts: number };
      expect(data.attempts).toBe(3);
    });

    it('locks the row for 60 seconds when the 5th attempt is wrong', async () => {
      const codeHash = await bcrypt.hash('111111', 4);
      const row = buildCode({ codeHash, attempts: 4 });
      mockPrisma.emailVerificationCode.findFirst.mockResolvedValue(row);
      mockPrisma.emailVerificationCode.update.mockResolvedValue({
        ...row,
        attempts: 5,
      });

      const before = Date.now();
      const result = await service.verify('user@example.com', '999999');
      const after = Date.now();

      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('unreachable');
      expect(result.reason).toBe('LOCKED');
      expect(result.lockedUntil).toBeDefined();
      const lockedMs = (result.lockedUntil as Date).getTime();
      expect(lockedMs).toBeGreaterThanOrEqual(before + 60 * 1000 - 1000);
      expect(lockedMs).toBeLessThanOrEqual(after + 60 * 1000 + 1000);

      // The row should also be marked consumed so further verifies on the
      // same code return NOT_FOUND — the user must resend.
      const updateCalls = mockPrisma.emailVerificationCode.update.mock
        .calls as [Prisma.EmailVerificationCodeUpdateArgs][];
      const data = updateCalls[0][0].data as {
        attempts: number;
        lockedUntil: Date;
        consumedAt: Date;
      };
      expect(data.attempts).toBe(5);
      expect(data.consumedAt).toBeInstanceOf(Date);
      expect(data.lockedUntil).toBeInstanceOf(Date);
    });
  });

  describe('start → verify round-trip', () => {
    it('a freshly issued code verifies successfully', async () => {
      // start()
      let persisted: EmailVerificationCode | null = null;
      mockPrisma.emailVerificationCode.findFirst.mockImplementation(() =>
        Promise.resolve(persisted),
      );
      mockPrisma.emailVerificationCode.updateMany.mockResolvedValue({
        count: 0,
      });
      mockPrisma.emailVerificationCode.create.mockImplementation(
        ({
          data,
        }: {
          // The service passes only the write-time fields; attempts /
          // lockedUntil / consumedAt come from Prisma schema defaults, so the
          // mock supplies them below. Typed Partial (not the full row) so the
          // explicit defaults are not seen as overwritten by the spread.
          data: Partial<EmailVerificationCode>;
        }) => {
          persisted = {
            id: 'code-1',
            createdAt: new Date(),
            attempts: 0,
            lockedUntil: null,
            consumedAt: null,
            ...data,
          } as EmailVerificationCode;
          return Promise.resolve(persisted);
        },
      );

      const startResult = await service.start('user@example.com');
      expect(startResult.status).toBe('sent');
      if (startResult.status !== 'sent') throw new Error('unreachable');

      // verify() should now see the persisted row.
      mockPrisma.emailVerificationCode.update.mockResolvedValue({});
      const verifyResult = await service.verify(
        'user@example.com',
        startResult.code,
      );
      expect(verifyResult).toEqual({ ok: true });
    });
  });
});
