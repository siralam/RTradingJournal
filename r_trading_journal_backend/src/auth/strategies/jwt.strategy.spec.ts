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

  const fakeUser = (passwordChangedAt: Date): User =>
    ({
      id: 'u1',
      email: 'a@b.c',
      name: 'A',
      password: 'h',
      passwordChangedAt,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    }) as User;

  it('throws when the user does not exist', async () => {
    mockUsers.findById.mockResolvedValue(null);
    await expect(
      strategy.validate({ sub: 'missing', email: 'a@b.c' } as JwtPayload),
    ).rejects.toBeInstanceOf(UnauthorizedException);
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
});
