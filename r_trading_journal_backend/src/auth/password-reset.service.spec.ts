import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import {
  PasswordResetService,
  RESET_REQUEST_COOLDOWN_MS,
} from './password-reset.service';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { GoogleAuthService } from './google-auth.service';
import { TrustedDeviceService } from './trusted-device/trusted-device.service';

const sha256 = (s: string): string =>
  createHash('sha256').update(s).digest('hex');

interface MockTx {
  $queryRaw: jest.Mock;
  passwordResetToken: {
    findUnique: jest.Mock;
    findFirst: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    updateMany: jest.Mock;
  };
  user: {
    findUnique: jest.Mock;
    update: jest.Mock;
  };
}

describe('PasswordResetService', () => {
  let service: PasswordResetService;

  const mockTx: MockTx = {
    $queryRaw: jest.fn(),
    passwordResetToken: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockPrisma = {
    user: { findUnique: jest.fn() },
    // Every caller uses the interactive shape: $transaction(cb) → cb(tx).
    $transaction: jest.fn(async (cb: (tx: MockTx) => Promise<unknown>) =>
      cb(mockTx),
    ),
  };

  const mockMail = { sendPasswordResetEmail: jest.fn() };
  const mockConfig = {
    get: jest.fn((key: string) =>
      key === 'WEB_BASE_URL' ? 'https://app.example.com' : undefined,
    ),
  };
  const mockGoogleAuth = { verifyAndMatchLinkedUser: jest.fn() };
  const mockTrustedDevices = {
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        PasswordResetService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfig },
        { provide: MailService, useValue: mockMail },
        { provide: GoogleAuthService, useValue: mockGoogleAuth },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
      ],
    }).compile();

    service = moduleRef.get(PasswordResetService);
  });

  describe('requestReset', () => {
    it('is a silent no-op for unknown emails (no token, no email)', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await service.requestReset('nobody@example.com', '1.2.3.4');

      expect(mockTx.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mockMail.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('invalidates prior outstanding tokens, creates a new hashed one, and sends a localized email', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        name: 'Alice',
        email: 'alice@example.com',
        settings: { preferredLanguage: 'zh-TW' },
      });
      mockTx.passwordResetToken.findFirst.mockResolvedValueOnce(null);
      mockTx.passwordResetToken.updateMany.mockResolvedValueOnce({ count: 1 });
      mockTx.passwordResetToken.create.mockResolvedValueOnce({});

      await service.requestReset('alice@example.com');

      expect(mockTx.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'user-1',
            usedAt: null,
          }) as Record<string, unknown>,
          data: { usedAt: expect.any(Date) as Date },
        }),
      );

      // The persisted token is the SHA-256 hash, never the raw value.
      const createCalls = mockTx.passwordResetToken.create.mock.calls as [
        { data: { tokenHash: string; userId: string } },
      ][];
      const createArg = createCalls[0][0];
      expect(createArg.data.userId).toBe('user-1');
      expect(createArg.data.tokenHash).toMatch(/^[a-f0-9]{64}$/);

      // Email goes out in the user's preferred locale, with the rendered
      // URL the caller assembled from WEB_BASE_URL + the raw token.
      const mailCalls = mockMail.sendPasswordResetEmail.mock.calls as [
        {
          to: string;
          locale: string;
          recipientName: string | null;
          resetUrl: string;
          ttlMinutes: number;
        },
      ][];
      const mailArg = mailCalls[0][0];
      expect(mailArg.to).toBe('alice@example.com');
      expect(mailArg.locale).toBe('zh-TW');
      expect(mailArg.recipientName).toBe('Alice');
      expect(mailArg.resetUrl).toMatch(
        /^https:\/\/app\.example\.com\/reset-password\?token=/,
      );
      expect(mailArg.ttlMinutes).toBe(30);
    });

    it('lowercases the lookup email (defense-in-depth behind the DTO transform)', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await service.requestReset('  Alice@Example.COM ');

      const findCalls = mockPrisma.user.findUnique.mock.calls as [
        { where: { email: string } },
      ][];
      expect(findCalls[0][0].where.email).toBe('alice@example.com');
    });

    it('defaults to English when the user has no preferred language', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        name: null,
        email: 'bob@example.com',
        settings: null,
      });

      await service.requestReset('bob@example.com');

      const mailCalls = mockMail.sendPasswordResetEmail.mock.calls as [
        { locale: string },
      ][];
      expect(mailCalls[0][0].locale).toBe('en');
    });
  });

  describe('requestReset cooldown', () => {
    const alice = {
      id: 'user-1',
      name: 'Alice',
      email: 'alice@example.com',
      settings: null,
    };

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-09-29T12:00:00.000Z'));
      mockPrisma.user.findUnique.mockResolvedValue(alice);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('skips silently when a token was made inside the window: no new token, no invalidation, no email', async () => {
      mockTx.passwordResetToken.findFirst.mockResolvedValueOnce({ id: 't0' });

      // Resolves like every other request: the caller cannot tell (ADR-34).
      await expect(
        service.requestReset('alice@example.com', '1.2.3.4'),
      ).resolves.toBeUndefined();

      expect(mockTx.passwordResetToken.updateMany).not.toHaveBeenCalled();
      expect(mockTx.passwordResetToken.create).not.toHaveBeenCalled();
      expect(mockMail.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('issues a token when nothing was made inside the window', async () => {
      mockTx.passwordResetToken.findFirst.mockResolvedValueOnce(null);

      await service.requestReset('alice@example.com');

      expect(mockTx.passwordResetToken.create).toHaveBeenCalledTimes(1);
      expect(mockMail.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    });

    it('writes createdAt from the same clock the check uses', async () => {
      mockTx.passwordResetToken.findFirst.mockResolvedValueOnce(null);

      await service.requestReset('alice@example.com');

      const createCalls = mockTx.passwordResetToken.create.mock.calls as [
        { data: { createdAt: Date } },
      ][];
      expect(createCalls[0][0].data.createdAt.toISOString()).toBe(
        '2026-09-29T12:00:00.000Z',
      );
    });

    it('treats a lock-wait timeout (P2028) as a silent skip, not an error', async () => {
      mockPrisma.$transaction.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Transaction timed out', {
          code: 'P2028',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.requestReset('alice@example.com'),
      ).resolves.toBeUndefined();
      expect(mockMail.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('still fails loudly on any other database error', async () => {
      mockPrisma.$transaction.mockRejectedValueOnce(new Error('db down'));

      await expect(service.requestReset('alice@example.com')).rejects.toThrow(
        'db down',
      );
    });

    it('locks the user row before checking, and checks createdAt only (used tokens count too)', async () => {
      mockTx.passwordResetToken.findFirst.mockResolvedValueOnce(null);

      await service.requestReset('alice@example.com');

      // The lock comes first, so a second request for the same account waits
      // and then sees this one's token.
      const lockOrder = mockTx.$queryRaw.mock.invocationCallOrder[0];
      const checkOrder =
        mockTx.passwordResetToken.findFirst.mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(checkOrder);
      const lockSql = (
        mockTx.$queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
      )[0].join('?');
      expect(lockSql).toMatch(/FOR NO KEY UPDATE/);
      expect(mockTx.$queryRaw.mock.calls[0]).toContain('user-1');

      const findArgs = mockTx.passwordResetToken.findFirst.mock.calls as [
        {
          where: { userId: string; createdAt: { gt: Date }; usedAt?: unknown };
        },
      ][];
      const where = findArgs[0][0].where;
      expect(where.userId).toBe('user-1');
      expect(where).not.toHaveProperty('usedAt');
      // Strictly after now − 60s: a token exactly 60s old no longer blocks.
      expect(where.createdAt.gt.toISOString()).toBe(
        new Date(
          Date.parse('2026-09-29T12:00:00.000Z') - RESET_REQUEST_COOLDOWN_MS,
        ).toISOString(),
      );
    });
  });

  describe('resetPassword', () => {
    const rawToken = 'raw-token-abc';
    const tokenHash = sha256(rawToken);

    it('rejects an unknown token', async () => {
      mockTx.passwordResetToken.findUnique.mockResolvedValue(null);

      await expect(
        service.resetPassword(rawToken, 'NewPassw0rd!'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an already-used token', async () => {
      mockTx.passwordResetToken.findUnique.mockResolvedValue({
        id: 't1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: new Date(),
      });

      await expect(
        service.resetPassword(rawToken, 'NewPassw0rd!'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects an expired token', async () => {
      mockTx.passwordResetToken.findUnique.mockResolvedValue({
        id: 't1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() - 1000),
        usedAt: null,
      });

      await expect(
        service.resetPassword(rawToken, 'NewPassw0rd!'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects when the new password equals the current one', async () => {
      const currentHash = await bcrypt.hash('SamePassw0rd!', 4);
      mockTx.passwordResetToken.findUnique.mockResolvedValue({
        id: 't1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: null,
      });
      mockTx.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      const attempt = service.resetPassword(rawToken, 'SamePassw0rd!');
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      // The web reset page keys its message off this code.
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'PASSWORD_REUSE' },
      });
      expect(mockTx.user.update).not.toHaveBeenCalled();
    });

    it('updates password, bumps passwordChangedAt, marks the token used, and invalidates siblings', async () => {
      const currentHash = await bcrypt.hash('OldPassw0rd!', 4);
      mockTx.passwordResetToken.findUnique.mockResolvedValue({
        id: 't1',
        userId: 'u1',
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: null,
      });
      mockTx.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      await service.resetPassword(rawToken, 'NewPassw0rd!');

      // Password is updated AND passwordChangedAt is bumped (session invalidation).
      const userUpdateCalls = mockTx.user.update.mock.calls as [
        {
          where: { id: string };
          data: { password: string; passwordChangedAt: Date };
        },
      ][];
      const userUpdateArg = userUpdateCalls[0][0];
      expect(userUpdateArg.where.id).toBe('u1');
      expect(userUpdateArg.data.passwordChangedAt).toBeInstanceOf(Date);
      // Stored value is a bcrypt hash, not the plaintext.
      expect(userUpdateArg.data.password).not.toBe('NewPassw0rd!');
      expect(
        await bcrypt.compare('NewPassw0rd!', userUpdateArg.data.password),
      ).toBe(true);

      // The consumed token is marked used.
      expect(mockTx.passwordResetToken.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 't1' },
          data: { usedAt: expect.any(Date) as Date },
        }),
      );

      // Siblings (other outstanding tokens for the same user) are invalidated.
      expect(mockTx.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'u1',
            id: { not: 't1' },
            usedAt: null,
          }) as Record<string, unknown>,
        }),
      );

      // Cross-phase fix #1: trusted-device rows revoked on password reset.
      // Allow the void-detached call to settle.
      await new Promise<void>((r) => setImmediate(r));
      expect(mockTrustedDevices.revokeAllForUser).toHaveBeenCalledWith('u1');
    });
  });

  describe('changePassword', () => {
    it('rejects when the user does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.changePassword(
          'missing',
          'OldPassw0rd!',
          'NewPassw0rd!',
          undefined,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects when the current password is wrong', async () => {
      const currentHash = await bcrypt.hash('OldPassw0rd!', 4);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      await expect(
        service.changePassword(
          'u1',
          'WrongPassw0rd!',
          'NewPassw0rd!',
          undefined,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('rejects when the new password equals the current one', async () => {
      const currentHash = await bcrypt.hash('SamePassw0rd!', 4);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      const attempt = service.changePassword(
        'u1',
        'SamePassw0rd!',
        'SamePassw0rd!',
        undefined,
      );
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      // Same error shape as the reset path.
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'PASSWORD_REUSE' },
      });
    });

    it('updates password, bumps passwordChangedAt, and invalidates outstanding reset tokens', async () => {
      const currentHash = await bcrypt.hash('OldPassw0rd!', 4);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      await service.changePassword(
        'u1',
        'OldPassw0rd!',
        'NewPassw0rd!',
        undefined,
      );

      const userUpdateCalls = mockTx.user.update.mock.calls as [
        {
          where: { id: string };
          data: { password: string; passwordChangedAt: Date };
        },
      ][];
      const userUpdateArg = userUpdateCalls[0][0];
      expect(userUpdateArg.data.passwordChangedAt).toBeInstanceOf(Date);
      expect(
        await bcrypt.compare('NewPassw0rd!', userUpdateArg.data.password),
      ).toBe(true);

      expect(mockTx.passwordResetToken.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: 'u1',
            usedAt: null,
          }) as Record<string, unknown>,
          data: { usedAt: expect.any(Date) as Date },
        }),
      );
    });

    it('sets initial password for a federated-only user (no currentPassword required, no passwordChangedAt bump) when a fresh Google ID token is provided', async () => {
      // Bumping passwordChangedAt would invalidate the JWT the caller used
      // for THIS request — bad UX for a Google-only user setting their first
      // password. There is no pre-existing password-tied session to kill, so
      // skipping the bump is safe. The Google ID token re-verification acts
      // as the sensitive-action gate in place of the missing currentPassword.
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: null,
      });
      mockGoogleAuth.verifyAndMatchLinkedUser.mockResolvedValueOnce(undefined);

      await expect(
        service.changePassword('u1', undefined, 'NewPassw0rd!', 'goog-tok'),
      ).resolves.toBeUndefined();

      expect(mockGoogleAuth.verifyAndMatchLinkedUser).toHaveBeenCalledWith(
        'u1',
        'goog-tok',
      );

      const userUpdateCalls = mockTx.user.update.mock.calls as [
        {
          where: { id: string };
          data: { password: string; passwordChangedAt?: Date };
        },
      ][];
      const arg = userUpdateCalls[0][0];
      expect(arg.data.passwordChangedAt).toBeUndefined();
      expect(await bcrypt.compare('NewPassw0rd!', arg.data.password)).toBe(
        true,
      );
    });

    it('rejects an initial-set request that omits the Google ID token (step-up missing)', async () => {
      // The JWT alone is too weak to set an initial password — without the
      // ID token re-verification, a stolen JWT could be turned into a
      // permanent email+password credential.
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: null,
      });

      await expect(
        service.changePassword('u1', undefined, 'NewPassw0rd!', undefined),
      ).rejects.toBeInstanceOf(BadRequestException);

      // Critically — no password write should have happened.
      expect(mockTx.user.update).not.toHaveBeenCalled();
    });

    it('propagates verifier rejection (mismatched sub) and does not write the password', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: null,
      });
      mockGoogleAuth.verifyAndMatchLinkedUser.mockRejectedValueOnce(
        new UnauthorizedException(
          'Google account does not match the linked identity',
        ),
      );

      await expect(
        service.changePassword('u1', undefined, 'NewPassw0rd!', 'attacker-tok'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(mockTx.user.update).not.toHaveBeenCalled();
    });

    it('rejects when user has a password but currentPassword is omitted', async () => {
      const currentHash = await bcrypt.hash('OldPassw0rd!', 4);
      mockPrisma.user.findUnique.mockResolvedValue({
        id: 'u1',
        password: currentHash,
      });

      await expect(
        service.changePassword('u1', undefined, 'NewPassw0rd!', undefined),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
