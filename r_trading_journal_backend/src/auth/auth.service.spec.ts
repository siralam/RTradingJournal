import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';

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
  const mockPrisma = { userIdentity: { findMany: jest.fn() } };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: mockPrisma },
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

  it('rejects federated-only accounts (no local password) with 400, not 401', async () => {
    // 401 would tell the client "your token is bad" and trigger auto-logout
    // in many SPAs. The caller IS authenticated; the operation just requires
    // a password to be set first, so we surface 400 BadRequest.
    mockUsers.findById.mockResolvedValue(makeUser({ password: null }));

    await expect(
      service.signOutOtherSessions('u1', 'whatever'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockUsers.revokeOtherSessions).not.toHaveBeenCalled();
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });
});

describe('AuthService.validateUser', () => {
  let service: AuthService;
  const mockUsers = { findByEmail: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: { sign: jest.fn() } },
        {
          provide: PrismaService,
          useValue: { userIdentity: { findMany: jest.fn() } },
        },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('returns kind=invalid for an unknown email', async () => {
    mockUsers.findByEmail.mockResolvedValue(null);
    const r = await service.validateUser('nobody@b.c', 'x');
    expect(r.kind).toBe('invalid');
  });

  it('returns kind=use_google when the matched user has no local password', async () => {
    // Distinguishable response is a deliberate UX trade-off — the controller
    // surfaces it as code:'USE_GOOGLE_LOGIN' so the web client can prompt.
    mockUsers.findByEmail.mockResolvedValue(makeUser({ password: null }));
    const r = await service.validateUser('a@b.c', 'anything');
    expect(r.kind).toBe('use_google');
  });

  it('returns kind=invalid for a wrong password (does not leak existence)', async () => {
    const stored = await bcrypt.hash('Right!Passw0rd', 4);
    mockUsers.findByEmail.mockResolvedValue(makeUser({ password: stored }));
    const r = await service.validateUser('a@b.c', 'wrong');
    expect(r.kind).toBe('invalid');
  });

  it('returns kind=ok with the user on a correct password', async () => {
    const stored = await bcrypt.hash('Right!Passw0rd', 4);
    const u = makeUser({ password: stored });
    mockUsers.findByEmail.mockResolvedValue(u);
    const r = await service.validateUser('a@b.c', 'Right!Passw0rd');
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.user.id).toBe(u.id);
  });
});

describe('AuthService.getProfile', () => {
  let service: AuthService;
  const mockPrisma = { userIdentity: { findMany: jest.fn() } };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: {} },
        { provide: JwtService, useValue: {} },
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('reports hasPassword=true and the linked providers', async () => {
    mockPrisma.userIdentity.findMany.mockResolvedValue([
      {
        provider: 'google',
        email: 'a@b.c',
        createdAt: new Date('2026-05-25T00:00:00Z'),
      },
    ]);
    const profile = await service.getProfile(
      makeUser({ password: 'hash', email: 'a@b.c' }),
    );
    expect(profile.hasPassword).toBe(true);
    expect(profile.linkedProviders).toHaveLength(1);
    expect(profile.linkedProviders[0].provider).toBe('google');
  });

  it('reports hasPassword=false for a federated-only account', async () => {
    mockPrisma.userIdentity.findMany.mockResolvedValue([
      {
        provider: 'google',
        email: 'a@b.c',
        createdAt: new Date('2026-05-25T00:00:00Z'),
      },
    ]);
    const profile = await service.getProfile(makeUser({ password: null }));
    expect(profile.hasPassword).toBe(false);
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
          provide: PrismaService,
          useValue: { userIdentity: { findMany: jest.fn() } },
        },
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
