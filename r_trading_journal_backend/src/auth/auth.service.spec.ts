import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtStrategy } from './strategies/jwt.strategy';

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    id: 'u1',
    email: 'a@b.c',
    name: 'A',
    password: 'will-be-overwritten',
    passwordChangedAt: new Date('2026-01-01T00:00:00Z'),
    sessionsRevokedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }) as User;

describe('AuthService.signOutOtherSessions', () => {
  let service: AuthService;
  const mockUsers = {
    findById: jest.fn(),
    revokeOtherSessions: jest.fn(),
  };
  const mockJwt = { sign: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('rejects when current password is incorrect (sensitive-action gate)', async () => {
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    mockUsers.findById.mockResolvedValue(makeUser({ password: stored }));

    await expect(
      service.signOutOtherSessions('u1', 'WrongPassw0rd!'),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    // No watermark bump, no token issued — the gate must short-circuit.
    expect(mockUsers.revokeOtherSessions).not.toHaveBeenCalled();
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  it('bumps the watermark and returns a fresh JWT on correct password', async () => {
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    mockUsers.findById.mockResolvedValue(makeUser({ password: stored }));
    mockUsers.revokeOtherSessions.mockImplementation((_id: string, at: Date) =>
      Promise.resolve(makeUser({ password: stored, sessionsRevokedAt: at })),
    );
    mockJwt.sign.mockReturnValue('fresh.jwt.token');

    const result = await service.signOutOtherSessions('u1', 'RealPassw0rd!');

    // Watermark bump uses an explicit `at` Date passed from the service.
    const revokeCalls = mockUsers.revokeOtherSessions.mock.calls as [
      string,
      Date,
    ][];
    const [, at] = revokeCalls[0];
    expect(at).toBeInstanceOf(Date);

    // The JWT is signed with an explicit `iat` claim derived from THAT SAME
    // Date — proves clock-drift safety (the iat cannot drift away from the
    // watermark we just wrote).
    const signCalls = mockJwt.sign.mock.calls as [
      { sub: string; email: string; iat: number },
    ][];
    const payload = signCalls[0][0];
    expect(payload.sub).toBe('u1');
    expect(payload.iat).toBe(Math.floor(at.getTime() / 1000));

    expect(result.accessToken).toBe('fresh.jwt.token');
    expect(result.user.id).toBe('u1');
  });

  it('propagates DB errors from the watermark update and signs no token', async () => {
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    mockUsers.findById.mockResolvedValue(makeUser({ password: stored }));
    mockUsers.revokeOtherSessions.mockRejectedValue(new Error('db down'));

    await expect(
      service.signOutOtherSessions('u1', 'RealPassw0rd!'),
    ).rejects.toThrow('db down');
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });
});

describe('AuthService.signOutOtherSessions ↔ JwtStrategy contract', () => {
  // Verifies the most load-bearing property of the design: the token returned
  // by signOutOtherSessions must pass JwtStrategy.validate against the user
  // row whose sessionsRevokedAt was just bumped. If this regresses, the
  // calling session is silently logged out by its own action.
  let service: AuthService;
  let strategy: JwtStrategy;

  // Single shared user row mutated by revokeOtherSessions. Both AuthService
  // and JwtStrategy read it via the mocked UsersService, so they see the
  // same updated state.
  let currentUser: User;

  const mockUsers = {
    findById: jest.fn(),
    revokeOtherSessions: jest.fn(),
  };
  const mockJwt = { sign: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    currentUser = makeUser({ password: stored });

    mockUsers.findById.mockImplementation(() => Promise.resolve(currentUser));
    mockUsers.revokeOtherSessions.mockImplementation(
      (_id: string, at: Date) => {
        currentUser = { ...currentUser, sessionsRevokedAt: at };
        return Promise.resolve(currentUser);
      },
    );
    // signed token isn't decoded — we test against the payload we passed in.
    mockJwt.sign.mockReturnValue('opaque');

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        JwtStrategy,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('test-secret') },
        },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
    strategy = moduleRef.get(JwtStrategy);
  });

  it('the fresh token survives JwtStrategy.validate against the bumped user row', async () => {
    await service.signOutOtherSessions('u1', 'RealPassw0rd!');

    // Recover the iat we passed to jwtService.sign — this is what the client
    // would receive embedded in the JWT in production.
    const signCalls = mockJwt.sign.mock.calls as [
      { sub: string; email: string; iat: number },
    ][];
    const { iat } = signCalls[0][0];

    // currentUser now has sessionsRevokedAt set by revokeOtherSessions.
    // The strategy must accept this iat against the bumped watermark.
    await expect(
      strategy.validate({ sub: 'u1', email: 'a@b.c', iat }),
    ).resolves.toMatchObject({ id: 'u1' });
  });

  it('a token issued 2 seconds BEFORE the revoke is rejected by JwtStrategy (regression guard)', async () => {
    await service.signOutOtherSessions('u1', 'RealPassw0rd!');
    const watermarkMs = currentUser.sessionsRevokedAt!.getTime();
    const staleIat = Math.floor(watermarkMs / 1000) - 2;

    await expect(
      strategy.validate({ sub: 'u1', email: 'a@b.c', iat: staleIat }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
