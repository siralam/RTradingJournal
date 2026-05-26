import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import { JwtStrategy } from './jwt.strategy';
import { UsersService } from '../../users/users.service';

interface JwtPayload {
  sub: string;
  email: string;
  iat?: number;
  aud?: string;
}

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  const mockUsers = { findById: jest.fn() };
  const mockConfig = { get: jest.fn().mockReturnValue('test-secret') };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        { provide: UsersService, useValue: mockUsers },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();
    strategy = moduleRef.get(JwtStrategy);
  });

  const fakeUser = (
    passwordChangedAt: Date,
    sessionsRevokedAt: Date | null = null,
  ): User =>
    ({
      id: 'u1',
      email: 'a@b.c',
      name: 'A',
      password: 'h',
      passwordChangedAt,
      sessionsRevokedAt,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }) as User;

  it('throws when the user does not exist', async () => {
    mockUsers.findById.mockResolvedValue(null);
    await expect(
      strategy.validate({ sub: 'missing', email: 'a@b.c' } as JwtPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // Token-class confusion defence. Onboarding tokens (signup /
  // login-step-up) are signed with the same JWT_SECRET but carry an
  // `aud` claim. Without this gate, an onboarding token's real `sub`
  // would elevate to a session — exactly the issue surfaced in the
  // Phase 6 review.
  it('rejects a token carrying any `aud` claim (token-class confusion guard)', async () => {
    // Don't even reach the findById path — the aud check is the gate.
    mockUsers.findById.mockResolvedValue(
      fakeUser(new Date('2026-01-01T00:00:00Z')),
    );
    await expect(
      strategy.validate({
        sub: 'u1',
        email: 'a@b.c',
        aud: 'onboarding:login-step-up',
        iat: Math.floor(Date.now() / 1000),
      } as JwtPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(mockUsers.findById).not.toHaveBeenCalled();
  });

  it('rejects a signup-audience token even though it has no `sub`', async () => {
    // Defence-in-depth: a signup token's payload is `{ email }` only
    // (no sub), so findById would already 401 — but the aud-gate must
    // be the visible reason, not "missing user".
    await expect(
      strategy.validate({
        sub: 'doesnt-matter',
        email: 'newbie@example.com',
        aud: 'onboarding:signup',
      } as JwtPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(mockUsers.findById).not.toHaveBeenCalled();
  });

  it('accepts a token issued AFTER the last password change', async () => {
    const changedAt = new Date('2026-05-01T00:00:00Z');
    mockUsers.findById.mockResolvedValue(fakeUser(changedAt));
    // iat 10s later
    const iat = Math.floor(changedAt.getTime() / 1000) + 10;
    const user = await strategy.validate({
      sub: 'u1',
      email: 'a@b.c',
      iat,
    });
    expect(user.id).toBe('u1');
  });

  it('rejects a token issued well BEFORE the last password change', async () => {
    const changedAt = new Date('2026-05-01T00:00:00Z');
    mockUsers.findById.mockResolvedValue(fakeUser(changedAt));
    const iat = Math.floor(changedAt.getTime() / 1000) - 10;
    await expect(
      strategy.validate({ sub: 'u1', email: 'a@b.c', iat }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a token issued in the SAME second as the password change (skew tolerance)', async () => {
    // changedAt has 500ms; iat truncates to the second below — equal-second case.
    const changedAt = new Date('2026-05-01T00:00:00.500Z');
    mockUsers.findById.mockResolvedValue(fakeUser(changedAt));
    const iat = Math.floor(changedAt.getTime() / 1000); // = changedAt seconds floor
    const user = await strategy.validate({
      sub: 'u1',
      email: 'a@b.c',
      iat,
    });
    expect(user.id).toBe('u1');
  });

  it('accepts a token whose iat is exactly 1 second before passwordChangedAt (boundary of skew)', async () => {
    const changedAt = new Date('2026-05-01T00:00:00.000Z');
    mockUsers.findById.mockResolvedValue(fakeUser(changedAt));
    const iat = Math.floor(changedAt.getTime() / 1000) - 1; // 1s earlier
    // issuedAtMs + 1000 === changedAtMs → NOT strictly less than → allowed
    const user = await strategy.validate({
      sub: 'u1',
      email: 'a@b.c',
      iat,
    });
    expect(user.id).toBe('u1');
  });

  it('rejects a token whose iat is 2 seconds before passwordChangedAt (outside skew)', async () => {
    const changedAt = new Date('2026-05-01T00:00:00.000Z');
    mockUsers.findById.mockResolvedValue(fakeUser(changedAt));
    const iat = Math.floor(changedAt.getTime() / 1000) - 2;
    await expect(
      strategy.validate({ sub: 'u1', email: 'a@b.c', iat }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts a token with no iat claim (defensive — passport-jwt always sets iat, but the code must not crash)', async () => {
    mockUsers.findById.mockResolvedValue(fakeUser(new Date()));
    const user = await strategy.validate({ sub: 'u1', email: 'a@b.c' });
    expect(user.id).toBe('u1');
  });

  describe('sessionsRevokedAt watermark', () => {
    it('rejects a token issued before sessionsRevokedAt (passwordChangedAt is older)', async () => {
      const oldPwdChange = new Date('2026-01-01T00:00:00Z');
      const revokedAt = new Date('2026-05-25T12:00:00Z');
      mockUsers.findById.mockResolvedValue(fakeUser(oldPwdChange, revokedAt));
      const iat = Math.floor(revokedAt.getTime() / 1000) - 60; // 1 min earlier
      await expect(
        strategy.validate({ sub: 'u1', email: 'a@b.c', iat }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('accepts a token issued AFTER sessionsRevokedAt', async () => {
      const oldPwdChange = new Date('2026-01-01T00:00:00Z');
      const revokedAt = new Date('2026-05-25T12:00:00Z');
      mockUsers.findById.mockResolvedValue(fakeUser(oldPwdChange, revokedAt));
      const iat = Math.floor(revokedAt.getTime() / 1000) + 5;
      const user = await strategy.validate({
        sub: 'u1',
        email: 'a@b.c',
        iat,
      });
      expect(user.id).toBe('u1');
    });

    it('uses the MAX of the two watermarks (passwordChangedAt later than sessionsRevokedAt)', async () => {
      const revokedAt = new Date('2026-01-01T00:00:00Z');
      const pwdChange = new Date('2026-05-25T12:00:00Z'); // later
      mockUsers.findById.mockResolvedValue(fakeUser(pwdChange, revokedAt));
      // Token issued AFTER the older watermark but BEFORE the newer one → reject.
      const iat = Math.floor(revokedAt.getTime() / 1000) + 60;
      await expect(
        strategy.validate({ sub: 'u1', email: 'a@b.c', iat }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('null sessionsRevokedAt does not affect validation (uses passwordChangedAt only)', async () => {
      const pwdChange = new Date('2026-05-01T00:00:00Z');
      mockUsers.findById.mockResolvedValue(fakeUser(pwdChange, null));
      const iat = Math.floor(pwdChange.getTime() / 1000) + 10;
      const user = await strategy.validate({
        sub: 'u1',
        email: 'a@b.c',
        iat,
      });
      expect(user.id).toBe('u1');
    });
  });
});
