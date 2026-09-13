import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import type { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { BCRYPT_COST } from './bcrypt.constants';
import { UsersService } from '../users/users.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { CaptchaService } from './captcha/captcha.service';
import { GoogleAuthService } from './google-auth.service';
import { TrustedDeviceService } from './trusted-device/trusted-device.service';
import { EmailOtpService } from './email-otp/email-otp.service';
import { MailService } from '../mail/mail.service';

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    id: 'u1',
    email: 'a@b.c',
    name: 'A',
    password: 'will-be-overwritten',
    passwordChangedAt: new Date('2026-01-01T00:00:00Z'),
    sessionsRevokedAt: null,
    // Phase 9 lockout fields — defaults match a fresh User row.
    failedLoginAttempts: 0,
    lockedUntil: null,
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
  // signOutOtherSessions doesn't touch any of these — empty mocks satisfy
  // the constructor signature added in Phase 5.
  const mockCaptcha = { verify: jest.fn() };
  const mockTrustedDevices = {
    validate: jest.fn(),
    mint: jest.fn(),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };
  const mockEmailOtp = { start: jest.fn(), verify: jest.fn() };
  const mockMail = {
    sendEmailOtp: jest.fn(),
    sendPasswordResetEmail: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: mockCaptcha },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: mockMail },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('rejects when current password is incorrect (sensitive-action gate)', async () => {
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    mockUsers.findById.mockResolvedValue(makeUser({ password: stored }));

    await expect(
      service.signOutOtherSessions('u1', 'WrongPassw0rd!', undefined),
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

    const result = await service.signOutOtherSessions(
      'u1',
      'RealPassw0rd!',
      undefined,
    );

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
      service.signOutOtherSessions('u1', 'RealPassw0rd!', undefined),
    ).rejects.toThrow('db down');
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  it('rejects federated-only accounts (no local password) without an idToken with 400', async () => {
    // 401 would tell the client "your token is bad" and trigger auto-logout
    // in many SPAs. The caller IS authenticated; the operation just requires
    // either a password or a fresh Google ID token, so we surface 400.
    mockUsers.findById.mockResolvedValue(makeUser({ password: null }));

    await expect(
      service.signOutOtherSessions('u1', 'whatever', undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockUsers.revokeOtherSessions).not.toHaveBeenCalled();
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  // Cross-phase fix #6: federated-only users can now sign-out-other-sessions
  // by supplying a fresh Google ID token instead of a password.
  it('accepts federated-only accounts with a valid Google ID token', async () => {
    mockUsers.findById.mockResolvedValue(makeUser({ password: null }));
    mockUsers.revokeOtherSessions.mockImplementation((_id: string, at: Date) =>
      Promise.resolve(makeUser({ password: null, sessionsRevokedAt: at })),
    );
    mockJwt.sign.mockReturnValue('fresh.jwt.token');

    // We need a real GoogleAuthService mock for this branch.
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: mockCaptcha },
        {
          provide: GoogleAuthService,
          useValue: {
            verifyAndMatchLinkedUser: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: mockMail },
      ],
    }).compile();
    const svc = moduleRef.get(AuthService);

    const result = await svc.signOutOtherSessions(
      'u1',
      undefined,
      'google.id.token',
    );

    expect(result.accessToken).toBe('fresh.jwt.token');
  });

  // Cross-phase fix #1: revoke all trusted-device rows during sign-out-other.
  it('revokes all trusted-device rows for the user', async () => {
    const stored = await bcrypt.hash('RealPassw0rd!', 4);
    mockUsers.findById.mockResolvedValue(makeUser({ password: stored }));
    mockUsers.revokeOtherSessions.mockImplementation((_id: string, at: Date) =>
      Promise.resolve(makeUser({ password: stored, sessionsRevokedAt: at })),
    );
    mockJwt.sign.mockReturnValue('fresh.jwt.token');

    await service.signOutOtherSessions('u1', 'RealPassw0rd!', undefined);
    // Allow the void-detached revoke to settle.
    await new Promise<void>((r) => setImmediate(r));

    expect(mockTrustedDevices.revokeAllForUser).toHaveBeenCalledWith('u1');
  });
});

describe('AuthService.refreshSession', () => {
  // A real JwtService (not a mock): the behaviour under test is which claims
  // the refreshed token carries, and how JwtStrategy judges them.
  const jwt = new JwtService({ secret: 'test-secret' });
  let service: AuthService;
  let strategy: JwtStrategy;
  let currentUser: User;

  const nowSec = () => Math.floor(Date.now() / 1000);
  const decode = (token: string) =>
    jwt.decode<{ iat: number; auth_time?: number; aud?: string }>(token);

  beforeEach(async () => {
    currentUser = makeUser();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        JwtStrategy,
        {
          provide: UsersService,
          useValue: { findById: jest.fn(() => Promise.resolve(currentUser)) },
        },
        { provide: JwtService, useValue: jwt },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('test-secret') },
        },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: {} },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
    strategy = moduleRef.get(JwtStrategy);
  });

  it('returns a fresh session token for the same user', () => {
    const loginToken = jwt.sign({ sub: 'u1', email: 'a@b.c' });

    const result = service.refreshSession(currentUser, loginToken);

    expect(result.user).toMatchObject({ id: 'u1', email: 'a@b.c' });
    const claims = jwt.verify<{ sub: string; aud?: string }>(
      result.accessToken,
    );
    expect(claims.sub).toBe('u1');
    // A plain session token: JwtStrategy rejects any token with an `aud`.
    expect(claims.aud).toBeUndefined();
  });

  it("keeps the session start: a login token's iat becomes auth_time", () => {
    const loginIat = nowSec() - 3 * 86400;
    const loginToken = jwt.sign({ sub: 'u1', email: 'a@b.c', iat: loginIat });

    const first = service.refreshSession(currentUser, loginToken);
    expect(decode(first.accessToken).auth_time).toBe(loginIat);

    // A second refresh carries the SAME start forward, not the first
    // refreshed token's iat.
    const second = service.refreshSession(currentUser, first.accessToken);
    expect(decode(second.accessToken).auth_time).toBe(loginIat);
  });

  it('a token refreshed just before a revoke is still rejected by the revoke (race guard)', async () => {
    // The race: refresh validated the old token, then the revoke was
    // written, then refresh signed the new token (iat after the watermark).
    const loginIat = nowSec() - 3600;
    const loginToken = jwt.sign({ sub: 'u1', email: 'a@b.c', iat: loginIat });
    const refreshed = service.refreshSession(currentUser, loginToken);
    currentUser = makeUser({
      sessionsRevokedAt: new Date((loginIat + 60) * 1000),
    });

    await expect(
      strategy.validate(
        jwt.decode<{ sub: string; email: string }>(refreshed.accessToken),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a session started after the revoke keeps working through a refresh', async () => {
    currentUser = makeUser({
      sessionsRevokedAt: new Date((nowSec() - 3600) * 1000),
    });
    const loginToken = jwt.sign({ sub: 'u1', email: 'a@b.c' });
    const refreshed = service.refreshSession(currentUser, loginToken);

    await expect(
      strategy.validate(
        jwt.decode<{ sub: string; email: string }>(refreshed.accessToken),
      ),
    ).resolves.toMatchObject({ id: 'u1' });
  });

  it('refuses a token that carries no session start', () => {
    const noTimestamp = jwt.sign(
      { sub: 'u1', email: 'a@b.c' },
      { noTimestamp: true },
    );
    expect(() => service.refreshSession(currentUser, noTimestamp)).toThrow(
      UnauthorizedException,
    );
    expect(() => service.refreshSession(currentUser, '')).toThrow(
      UnauthorizedException,
    );
  });
});

describe('AuthService.validateUser', () => {
  let service: AuthService;
  const mockUsers = { findByEmail: jest.fn() };
  // Phase 9 validateUser writes to prisma.user.update on failure
  // transitions (increment counter, set lockedUntil) and to the
  // hash-guarded prisma.user.updateMany on success transitions
  // (clear failure state, ADR-59 rehash). Wire both mocks here.
  const mockPrisma = {
    userIdentity: { findMany: jest.fn() },
    user: {
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: { sign: jest.fn() } },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: {} },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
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

  // ── Phase 9 lockout state machine ────────────────────────────────────

  it('increments failedLoginAttempts and reports attemptsLeft on wrong password', async () => {
    const stored = await bcrypt.hash('Right!', 4);
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({ password: stored, failedLoginAttempts: 2 }),
    );

    const r = await service.validateUser('a@b.c', 'WRONG');

    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') throw new Error('unreachable');
    // After 3rd failure: 5 - 3 = 2 attempts left.
    expect(r.attemptsLeft).toBe(2);

    const updateCalls = mockPrisma.user.update.mock.calls as [
      { where: { id: string }; data: { failedLoginAttempts: number } },
    ][];
    expect(updateCalls[0][0].data.failedLoginAttempts).toBe(3);
  });

  it('locks the account on the 5th wrong password and resets the counter', async () => {
    const stored = await bcrypt.hash('Right!', 4);
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({ password: stored, failedLoginAttempts: 4 }),
    );

    const before = Date.now();
    const r = await service.validateUser('a@b.c', 'WRONG');
    const after = Date.now();

    expect(r.kind).toBe('locked');
    if (r.kind !== 'locked') throw new Error('unreachable');
    const lockedMs = r.lockedUntil.getTime();
    expect(lockedMs).toBeGreaterThanOrEqual(before + 120_000 - 1000);
    expect(lockedMs).toBeLessThanOrEqual(after + 120_000 + 1000);

    // Counter reset to 0 (post-lock window starts fresh) AND
    // lockedUntil set in one write.
    const updateCalls = mockPrisma.user.update.mock.calls as [
      {
        where: { id: string };
        data: { failedLoginAttempts: number; lockedUntil: Date };
      },
    ][];
    const data = updateCalls[0][0].data;
    expect(data.failedLoginAttempts).toBe(0);
    expect(data.lockedUntil).toBeInstanceOf(Date);
  });

  it('rejects with kind=locked when the account is already locked (no bcrypt, no DB write)', async () => {
    // bcrypt.compare can't be spied on directly (CommonJS export) —
    // we assert the lock branch short-circuits by observing that
    // (a) the result matches the existing lockedUntil verbatim
    // (no new Date wrapper minted by the code path), and
    // (b) prisma.user.update is NOT called (the branch returns
    // before any state mutation). Together those prove bcrypt was
    // skipped: the only way to reach update is past the bcrypt
    // compare.
    const stored = await bcrypt.hash('Right!', 4);
    const lockedUntil = new Date(Date.now() + 60_000);
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({ password: stored, lockedUntil }),
    );

    const r = await service.validateUser('a@b.c', 'Right!');

    expect(r).toEqual({ kind: 'locked', lockedUntil });
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it('lets a user back in after the lock window expires', async () => {
    const stored = await bcrypt.hash('Right!', 4);
    // lockedUntil in the past — gate doesn't trip.
    const expiredLock = new Date(Date.now() - 5_000);
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({
        password: stored,
        // After the lock-set the counter was reset to 0; preserve that.
        failedLoginAttempts: 0,
        lockedUntil: expiredLock,
      }),
    );

    const r = await service.validateUser('a@b.c', 'Right!');

    expect(r.kind).toBe('ok');
    // Stale lockedUntil cleared on success (via the hash-guarded
    // updateMany success-path write).
    const updateCalls = mockPrisma.user.updateMany.mock.calls as [
      { data: { failedLoginAttempts: number; lockedUntil: Date | null } },
    ][];
    expect(updateCalls[0][0].data.lockedUntil).toBeNull();
  });

  it('does not write to the DB on a clean success (no failures, no lock)', async () => {
    // Common case: user types the right password on the first try with
    // a clean account. We don't want an extra UPDATE per login. The
    // stored hash must be at the CURRENT cost here — a lower-cost hash
    // would legitimately trigger the rehash-on-login write.
    const stored = await bcrypt.hash('Right!', BCRYPT_COST);
    mockUsers.findByEmail.mockResolvedValue(makeUser({ password: stored }));

    const r = await service.validateUser('a@b.c', 'Right!');

    expect(r.kind).toBe('ok');
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('transparently re-hashes a legacy lower-cost hash on successful login without bumping passwordChangedAt', async () => {
    // ADR-59 rehash-on-login: a pre-bump (cost < BCRYPT_COST) hash is
    // upgraded using the just-verified plaintext. The write must NOT
    // touch passwordChangedAt — the secret is unchanged, and bumping
    // the watermark would kill every session of a user who merely
    // logged in.
    const stored = await bcrypt.hash('Right!', 4);
    mockUsers.findByEmail.mockResolvedValue(makeUser({ password: stored }));

    const r = await service.validateUser('a@b.c', 'Right!');

    expect(r.kind).toBe('ok');
    const updateCalls = mockPrisma.user.updateMany.mock.calls as [
      {
        where: { id: string; password: string };
        data: Record<string, unknown>;
      },
    ][];
    expect(updateCalls).toHaveLength(1);
    // TOCTOU guard: the write must match on the exact hash that was
    // verified, so a concurrent password change/reset committed during
    // the ~500ms bcrypt window turns this into a 0-row no-op instead
    // of being clobbered by a re-hash of the OLD plaintext.
    expect(updateCalls[0][0].where).toEqual({ id: 'u1', password: stored });
    const data = updateCalls[0][0].data;
    expect(data.passwordChangedAt).toBeUndefined();
    // Clean account — no failure-state fields ride along.
    expect(data.failedLoginAttempts).toBeUndefined();
    const newHash = data.password as string;
    expect(bcrypt.getRounds(newHash)).toBe(BCRYPT_COST);
    await expect(bcrypt.compare('Right!', newHash)).resolves.toBe(true);
  });

  it('clears a stale (past) lockedUntil on intermediate failures', async () => {
    // After a lock-then-expiry, the row still carries the past
    // lockedUntil until the next mutation. A wrong-password attempt
    // (post-expiry) must clear it as a side-effect so the row
    // doesn't carry dead state forever.
    const stored = await bcrypt.hash('Right!', 4);
    const pastLock = new Date(Date.now() - 60_000);
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({
        password: stored,
        failedLoginAttempts: 0,
        lockedUntil: pastLock,
      }),
    );

    const r = await service.validateUser('a@b.c', 'WRONG');

    expect(r.kind).toBe('invalid');
    const updateCalls = mockPrisma.user.update.mock.calls as [
      { data: { failedLoginAttempts: number; lockedUntil?: null } },
    ][];
    expect(updateCalls[0][0].data.failedLoginAttempts).toBe(1);
    expect(updateCalls[0][0].data.lockedUntil).toBeNull();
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
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: {} },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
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
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        {
          provide: TrustedDeviceService,
          useValue: {
            revokeAllForUser: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
    strategy = moduleRef.get(JwtStrategy);
  });

  it('the fresh token survives JwtStrategy.validate against the bumped user row', async () => {
    await service.signOutOtherSessions('u1', 'RealPassw0rd!', undefined);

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
    await service.signOutOtherSessions('u1', 'RealPassw0rd!', undefined);
    const watermarkMs = currentUser.sessionsRevokedAt!.getTime();
    const staleIat = Math.floor(watermarkMs / 1000) - 2;

    await expect(
      strategy.validate({ sub: 'u1', email: 'a@b.c', iat: staleIat }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

// Onboarding-flow orchestrator. Exercises the routing table: the path the
// caller returns depends on captcha × cookie × user-existence × user has
// local-password. The fire-and-forget OTP send is asserted by checking the
// MailService mock was (or was not) eventually called.
describe('AuthService.emailStatus', () => {
  let service: AuthService;
  const mockUsers = { findByEmail: jest.fn() };
  const mockPrisma = {
    user: { findUnique: jest.fn() },
    userIdentity: { findMany: jest.fn() },
  };
  const mockCaptcha = { verify: jest.fn() };
  const mockTrustedDevices = {
    validate: jest.fn(),
    mint: jest.fn(),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };
  const mockEmailOtp = { start: jest.fn() };
  const mockMail = {
    sendEmailOtp: jest.fn(),
    sendPasswordResetEmail: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: {} },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: mockCaptcha },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: mockMail },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  // Drain the void-detached dispatchOtpSend chain so assertions on
  // mockMail aren't racing it. Works in unit tests because every mocked
  // dependency (emailOtp.start, mail.sendEmailOtp) resolves
  // synchronously via Promise.resolve — a single setImmediate would be
  // enough today; the second is belt-and-braces in case a mock is later
  // changed to defer (e.g. mockImplementation that awaits). For
  // integration tests with real bcrypt / Resend, this helper will NOT
  // be sufficient: those calls hit the libuv thread-pool / network and
  // need explicit awaits, not microtask flushing.
  const flushVoidChain = async (): Promise<void> => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  const userRow = (overrides: Record<string, unknown> = {}): unknown => ({
    id: 'user-1',
    email: 'user@example.com',
    password: 'bcrypt-hash',
    settings: { preferredLanguage: 'en' },
    ...overrides,
  });

  it('returns path=password when captcha passes, cookie is valid, and user has a password', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    mockTrustedDevices.validate.mockResolvedValue({ id: 'device-1' });

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: 'device-1.rawtoken',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'password' });
    // No OTP send on the fast path.
    await flushVoidChain();
    expect(mockEmailOtp.start).not.toHaveBeenCalled();
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('falls through to otp when the cookie does not match the user', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    mockTrustedDevices.validate.mockResolvedValue(null); // userId mismatch
    mockEmailOtp.start.mockResolvedValue({
      status: 'sent',
      code: '123456',
      expiresAt: new Date(),
    });
    mockMail.sendEmailOtp.mockResolvedValue(undefined);

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: 'device-other.rawtoken',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledWith('user@example.com');
    expect(mockMail.sendEmailOtp).toHaveBeenCalledTimes(1);
  });

  it('falls through to otp when the user has no local password (Google-only)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow({ password: null }));
    // validate IS called (constant-time guarantee), but its result does
    // not open the password path because the user has no password.
    mockTrustedDevices.validate.mockResolvedValue({ id: 'device-1' });
    mockEmailOtp.start.mockResolvedValue({
      status: 'sent',
      code: '123456',
      expiresAt: new Date(),
    });
    mockMail.sendEmailOtp.mockResolvedValue(undefined);

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: 'device-1.rawtoken',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    expect(mockTrustedDevices.validate).toHaveBeenCalledTimes(1);
    await flushVoidChain();
    expect(mockMail.sendEmailOtp).toHaveBeenCalledTimes(1);
  });

  it('runs validate even when the email does not exist (constant-time guarantee)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockTrustedDevices.validate.mockResolvedValue(null);
    mockEmailOtp.start.mockResolvedValue({ status: 'sent', code: '123456' });

    const result = await service.emailStatus({
      email: 'nobody@example.com',
      captchaToken: 'tk',
      cookie: 'device-1.rawtoken',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    // The whole point of Phase 5's review fix: validate runs regardless
    // of user existence so the response wall-clock doesn't leak it.
    expect(mockTrustedDevices.validate).toHaveBeenCalledTimes(1);
    // Sentinel UUID is passed as the expected userId — never a real id.
    const validateCalls = mockTrustedDevices.validate.mock.calls as [
      string,
      string,
    ][];
    expect(validateCalls[0][1]).toBe('00000000-0000-0000-0000-000000000000');
    // OTP IS dispatched for unknown emails too (signup flow); anti-
    // enumeration is preserved by identical response body + timing.
    await flushVoidChain();
    expect(mockMail.sendEmailOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'nobody@example.com',
        locale: 'en',
      }),
    );
  });

  it('returns path=otp + enqueues an OTP send for an existing user with no cookie', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(
      userRow({ settings: { preferredLanguage: 'zh-TW' } }),
    );
    mockEmailOtp.start.mockResolvedValue({
      status: 'sent',
      code: '654321',
      expiresAt: new Date(),
    });
    mockMail.sendEmailOtp.mockResolvedValue(undefined);

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledWith('user@example.com');
    // Locale propagated from UserSettings.preferredLanguage.
    expect(mockMail.sendEmailOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'user@example.com',
        locale: 'zh-TW',
        code: '654321',
      }),
    );
  });

  it('returns path=otp for an unknown email and DISPATCHES an OTP with default locale (signup flow)', async () => {
    // Anti-enumeration argument doesn't justify withholding the OTP:
    // the attacker doesn't own the probed inbox and can't observe the
    // code, while a legitimate new user needs the OTP to complete
    // signup. See `emailStatus` for the full rationale.
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockEmailOtp.start.mockResolvedValue({ status: 'sent', code: '111111' });

    const result = await service.emailStatus({
      email: 'nobody@example.com',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledWith('nobody@example.com');
    expect(mockMail.sendEmailOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'nobody@example.com',
        // Defaults to 'en' when no User row exists (no settings to read).
        locale: 'en',
        code: '111111',
      }),
    );
  });

  it('swallows dispatch errors for unknown emails (constant-time parity)', async () => {
    // Critical: any unhandled rejection on the unknown-email path would
    // be a regression — the fire-and-forget swallow at
    // `dispatchOtpSend` is what keeps response timing identical to the
    // known-email path. A transient DB outage in `start()` for an
    // attacker-supplied unknown email must NOT bubble.
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockEmailOtp.start.mockRejectedValue(new Error('db is down'));

    const result = await service.emailStatus({
      email: 'nobody@example.com',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('short-circuits on captcha failure — no DB lookup, no validate, no OTP dispatch', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: false });
    // Even if a row would be returned, we should never get there:
    mockPrisma.user.findUnique.mockResolvedValue(userRow());

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'bad-token',
      cookie: 'device-1.rawtoken',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    // Captcha gate cuts off ALL downstream work — denial-of-wallet
    // mitigation. A bot that fails captcha shouldn't trigger a DB hit.
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    expect(mockTrustedDevices.validate).not.toHaveBeenCalled();
    await flushVoidChain();
    expect(mockEmailOtp.start).not.toHaveBeenCalled();
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('lowercases the email + trims whitespace before the DB lookup', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);

    await service.emailStatus({
      email: '  USER@EXAMPLE.COM  ',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    const findCalls = mockPrisma.user.findUnique.mock.calls as [
      { where: { email: string } },
    ][];
    expect(findCalls[0][0].where.email).toBe('user@example.com');
  });

  it('skips the OTP send when EmailOtpService is in cooldown', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    mockEmailOtp.start.mockResolvedValue({
      status: 'cooldown',
      retryAfterMs: 25_000,
    });

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    // start() ran (the orchestrator can't know the cooldown state without
    // asking), but no email goes out — the prior code is still valid.
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('skips the OTP send when EmailOtpService reports the row is locked', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    mockEmailOtp.start.mockResolvedValue({
      status: 'locked',
      lockedUntil: new Date(Date.now() + 60_000),
    });

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: undefined,
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('handles a malformed cookie value gracefully (validate returns null, falls through to otp)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    // TrustedDeviceService.validate handles malformed input (no `.`,
    // empty halves, etc.) by returning null. The orchestrator must
    // tolerate that — no exception, just fall through to OTP path.
    mockTrustedDevices.validate.mockResolvedValue(null);
    mockEmailOtp.start.mockResolvedValue({
      status: 'sent',
      code: '111111',
      expiresAt: new Date(),
    });
    mockMail.sendEmailOtp.mockResolvedValue(undefined);

    const result = await service.emailStatus({
      email: 'user@example.com',
      captchaToken: 'tk',
      cookie: 'garbage-no-dot',
      remoteIp: '1.2.3.4',
    });

    expect(result).toEqual({ path: 'otp' });
    expect(mockTrustedDevices.validate).toHaveBeenCalledWith(
      'garbage-no-dot',
      'user-1',
    );
    await flushVoidChain();
    expect(mockMail.sendEmailOtp).toHaveBeenCalledTimes(1);
  });
});

// /auth/email-otp/verify orchestrator. Maps EmailOtpService.verify
// outcomes onto wire-format codes and mints the appropriate short-lived
// JWT on success. Doesn't repeat EmailOtpService's own tests — it
// stubs the verify result and asserts the orchestrator's branching.
describe('AuthService.verifyEmailOtp', () => {
  let service: AuthService;
  const mockUsers = { findByEmail: jest.fn() };
  const mockJwt = { sign: jest.fn() };
  const mockEmailOtp = { verify: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: {} },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('returns kind=login with a step-up token when the email matches a user', async () => {
    mockEmailOtp.verify.mockResolvedValue({ ok: true });
    mockUsers.findByEmail.mockResolvedValue(
      makeUser({ id: 'u1', email: 'user@example.com' }),
    );
    mockJwt.sign.mockReturnValue('step-up.jwt.token');

    const result = await service.verifyEmailOtp({
      email: 'user@example.com',
      code: '123456',
    });

    expect(result).toEqual({ kind: 'login', loginToken: 'step-up.jwt.token' });

    // Audience and TTL must match the consumed-side expectation in
    // Phase 9's /auth/login. The token's payload carries `sub` so the
    // login endpoint can resolve the user by id without re-looking-up.
    const signCalls = mockJwt.sign.mock.calls as [
      { sub: string; email: string },
      { audience: string; expiresIn: string },
    ][];
    const [payload, options] = signCalls[0];
    expect(payload).toEqual({ sub: 'u1', email: 'user@example.com' });
    expect(options.audience).toBe('onboarding:login-step-up');
    expect(options.expiresIn).toBe('10m');
  });

  it('returns kind=signup with a signup token when no user matches', async () => {
    mockEmailOtp.verify.mockResolvedValue({ ok: true });
    mockUsers.findByEmail.mockResolvedValue(null);
    mockJwt.sign.mockReturnValue('signup.jwt.token');

    const result = await service.verifyEmailOtp({
      email: 'newbie@example.com',
      code: '654321',
    });

    expect(result).toEqual({
      kind: 'signup',
      signupToken: 'signup.jwt.token',
    });
    const signCalls = mockJwt.sign.mock.calls as [
      { email: string },
      { audience: string; expiresIn: string },
    ][];
    const [payload, options] = signCalls[0];
    expect(payload).toEqual({ email: 'newbie@example.com' });
    // Distinct audience prevents a signup token from being substituted
    // for a step-up token at the /auth/login consumer.
    expect(options.audience).toBe('onboarding:signup');
    expect(options.expiresIn).toBe('10m');
  });

  it('throws 401 INVALID_OTP with attemptsLeft when the code is wrong', async () => {
    mockEmailOtp.verify.mockResolvedValue({
      ok: false,
      reason: 'INVALID',
      attemptsLeft: 3,
    });

    await expect(
      service.verifyEmailOtp({ email: 'user@example.com', code: '000000' }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_OTP', attemptsLeft: 3 },
    });
    expect(mockJwt.sign).not.toHaveBeenCalled();
  });

  it('collapses NOT_FOUND into INVALID_OTP (no enumeration via "did you start the OTP?")', async () => {
    mockEmailOtp.verify.mockResolvedValue({
      ok: false,
      reason: 'NOT_FOUND',
    });

    let caught: unknown;
    try {
      await service.verifyEmailOtp({
        email: 'user@example.com',
        code: '123456',
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeDefined();
    const body = (caught as { response: Record<string, unknown> }).response;
    expect(body.code).toBe('INVALID_OTP');
    // Anti-enumeration regression guard: the wire-format MUST NOT carry
    // attemptsLeft on a NOT_FOUND outcome — that would tell the attacker
    // "no OTP session exists for this email" which collapses the
    // existence signal /email-status went to so much trouble to hide.
    expect(body.attemptsLeft).toBeUndefined();
  });

  it('throws 401 OTP_EXPIRED when the code is past its TTL', async () => {
    mockEmailOtp.verify.mockResolvedValue({ ok: false, reason: 'EXPIRED' });

    await expect(
      service.verifyEmailOtp({ email: 'user@example.com', code: '123456' }),
    ).rejects.toMatchObject({
      response: { code: 'OTP_EXPIRED' },
    });
  });

  it('throws 401 OTP_LOCKED with the lockedUntil ISO string', async () => {
    const lockedUntil = new Date('2026-05-26T10:00:00Z');
    mockEmailOtp.verify.mockResolvedValue({
      ok: false,
      reason: 'LOCKED',
      lockedUntil,
    });

    await expect(
      service.verifyEmailOtp({ email: 'user@example.com', code: '000000' }),
    ).rejects.toMatchObject({
      response: {
        code: 'OTP_LOCKED',
        lockedUntil: lockedUntil.toISOString(),
      },
    });
  });

  it('lowercases + trims the email before calling EmailOtpService.verify', async () => {
    mockEmailOtp.verify.mockResolvedValue({ ok: true });
    mockUsers.findByEmail.mockResolvedValue(null);
    mockJwt.sign.mockReturnValue('jwt');

    await service.verifyEmailOtp({
      email: '  USER@EXAMPLE.COM  ',
      code: '123456',
    });

    expect(mockEmailOtp.verify).toHaveBeenCalledWith(
      'user@example.com',
      '123456',
    );
    expect(mockUsers.findByEmail).toHaveBeenCalledWith('user@example.com');
  });
});

// /auth/email-otp/resend orchestrator. Mirrors emailStatus minus the
// trusted-device branch — same anti-enumeration shape (return is void,
// regardless of email existence / cooldown / lock state).
describe('AuthService.resendEmailOtp', () => {
  let service: AuthService;
  const mockPrisma = { user: { findUnique: jest.fn() } };
  const mockCaptcha = { verify: jest.fn() };
  const mockEmailOtp = { start: jest.fn() };
  const mockMail = { sendEmailOtp: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: {} },
        { provide: JwtService, useValue: {} },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: mockCaptcha },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: {} },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: mockMail },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  // Same dual-setImmediate flush as the emailStatus tests — for the same
  // reason: dispatchOtpSend has two awaits (start + sendEmailOtp).
  const flushVoidChain = async (): Promise<void> => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
  };

  const userRow = (overrides: Record<string, unknown> = {}): unknown => ({
    id: 'user-1',
    email: 'user@example.com',
    settings: { preferredLanguage: 'en' },
    ...overrides,
  });

  it('dispatches an OTP send for an existing user when captcha passes', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(
      userRow({ settings: { preferredLanguage: 'zh-TW' } }),
    );
    mockEmailOtp.start.mockResolvedValue({
      status: 'sent',
      code: '424242',
      expiresAt: new Date(),
    });
    mockMail.sendEmailOtp.mockResolvedValue(undefined);

    await service.resendEmailOtp({
      email: 'user@example.com',
      captchaToken: 'tk',
      remoteIp: '1.2.3.4',
    });

    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledWith('user@example.com');
    expect(mockMail.sendEmailOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'user@example.com',
        locale: 'zh-TW',
        code: '424242',
      }),
    );
  });

  it('dispatches with default locale when the email is unknown (in-flight signup resend)', async () => {
    // Same rationale as emailStatus' unknown-email branch: anti-
    // enumeration is preserved by identical response shape + timing;
    // withholding the OTP would block signup-resend (the user is
    // mid-signup, has no User row yet, and needs the new code).
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockEmailOtp.start.mockResolvedValue({ status: 'sent', code: '222222' });

    await expect(
      service.resendEmailOtp({
        email: 'nobody@example.com',
        captchaToken: 'tk',
        remoteIp: '1.2.3.4',
      }),
    ).resolves.toBeUndefined();

    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledWith('nobody@example.com');
    expect(mockMail.sendEmailOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'nobody@example.com',
        locale: 'en',
        code: '222222',
      }),
    );
  });

  it('short-circuits on captcha failure — no DB lookup, no dispatch', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: false });

    await service.resendEmailOtp({
      email: 'user@example.com',
      captchaToken: 'bad',
      remoteIp: '1.2.3.4',
    });

    // Same denial-of-wallet mitigation as emailStatus — captcha cuts off
    // ALL downstream work for bots.
    expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    await flushVoidChain();
    expect(mockEmailOtp.start).not.toHaveBeenCalled();
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('silently absorbs the cooldown branch (no email send, no error)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    // EmailOtpService.start returns cooldown when called within 30s of
    // the prior send — orchestrator should NOT send mail. The user keeps
    // using the prior code; the frontend's client-side timer prevents
    // them from clicking resend again until the cooldown expires anyway.
    mockEmailOtp.start.mockResolvedValue({
      status: 'cooldown',
      retryAfterMs: 25_000,
    });

    await service.resendEmailOtp({
      email: 'user@example.com',
      captchaToken: 'tk',
      remoteIp: '1.2.3.4',
    });

    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('silently absorbs the locked branch (parity with emailStatus)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    mockEmailOtp.start.mockResolvedValue({
      status: 'locked',
      lockedUntil: new Date(Date.now() + 60_000),
    });

    await service.resendEmailOtp({
      email: 'user@example.com',
      captchaToken: 'tk',
      remoteIp: '1.2.3.4',
    });

    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('does not propagate dispatch-chain errors (fire-and-forget regression guard)', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(userRow());
    // Simulate a transient DB outage on the start() path. dispatchOtpSend
    // wraps the whole chain in try/catch, but the void-detach happens
    // BEFORE the try opens — verify the public method still resolves
    // cleanly. Without this guard, a refactor that drops the try/catch
    // would surface as a 500 to a user clicking resend.
    mockEmailOtp.start.mockRejectedValue(new Error('db transient'));

    await expect(
      service.resendEmailOtp({
        email: 'user@example.com',
        captchaToken: 'tk',
        remoteIp: '1.2.3.4',
      }),
    ).resolves.toBeUndefined();

    await flushVoidChain();
    expect(mockEmailOtp.start).toHaveBeenCalledTimes(1);
    expect(mockMail.sendEmailOtp).not.toHaveBeenCalled();
  });

  it('lowercases + trims the email before the lookup', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);

    await service.resendEmailOtp({
      email: '  USER@EXAMPLE.COM  ',
      captchaToken: 'tk',
      remoteIp: '1.2.3.4',
    });

    const findCalls = mockPrisma.user.findUnique.mock.calls as [
      { where: { email: string } },
    ][];
    expect(findCalls[0][0].where.email).toBe('user@example.com');
  });
});

// /auth/signup — consumes the short-lived signupToken from
// /auth/email-otp/verify, creates the account, mints the trusted-device
// cookie, returns an auth response.
describe('AuthService.signup', () => {
  let service: AuthService;
  const mockUsers = { create: jest.fn() };
  const mockJwt = { sign: jest.fn(), verify: jest.fn() };
  const mockTrustedDevices = {
    mint: jest.fn(),
    validate: jest.fn(),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('verifies the signup token with the signup audience and creates the user', async () => {
    mockJwt.verify.mockReturnValue({ email: 'newbie@example.com' });
    const created = makeUser({
      id: 'u-new',
      email: 'newbie@example.com',
      password: 'hash',
    });
    mockUsers.create.mockResolvedValue(created);
    mockTrustedDevices.mint.mockResolvedValue('device-1.rawtoken');
    mockJwt.sign.mockReturnValue('session.jwt.token');

    const result = await service.signup({
      email: 'newbie@example.com',
      password: 'Passw0rd!',
      signupToken: 'signup.jwt.token',
      userAgent: 'Mozilla/5.0',
    });

    // Token verified with the right audience — without this, a session
    // token (no aud) would slip through.
    const verifyCalls = mockJwt.verify.mock.calls as [
      string,
      { audience: string },
    ][];
    expect(verifyCalls[0][0]).toBe('signup.jwt.token');
    expect(verifyCalls[0][1].audience).toBe('onboarding:signup');

    // User created with the email from the BODY (not the token) —
    // they're verified equal at this point.
    expect(mockUsers.create).toHaveBeenCalledWith({
      email: 'newbie@example.com',
      password: 'Passw0rd!',
    });

    // Trusted-device cookie minted for the new user.
    expect(mockTrustedDevices.mint).toHaveBeenCalledWith(
      'u-new',
      'Mozilla/5.0',
    );

    // Auth response carries the freshly-signed session JWT + user.
    expect(result.auth.accessToken).toBe('session.jwt.token');
    expect(result.auth.user.id).toBe('u-new');
    expect(result.trustedDeviceCookie).toBe('device-1.rawtoken');
  });

  it('threads the browser timezone captured at sign-up to UsersService.create', async () => {
    mockJwt.verify.mockReturnValue({ email: 'tz@example.com' });
    mockUsers.create.mockResolvedValue(
      makeUser({ id: 'u-tz', email: 'tz@example.com', password: 'hash' }),
    );
    mockTrustedDevices.mint.mockResolvedValue('device-2.rawtoken');
    mockJwt.sign.mockReturnValue('session.jwt.token');

    await service.signup({
      email: 'tz@example.com',
      password: 'Passw0rd!',
      signupToken: 'signup.jwt.token',
      timezone: 'Asia/Hong_Kong',
    });

    // The raw tz is passed through; canonicalisation + UTC fallback happen
    // inside UsersService.create (covered by users.service.spec).
    expect(mockUsers.create).toHaveBeenCalledWith({
      email: 'tz@example.com',
      password: 'Passw0rd!',
      timezone: 'Asia/Hong_Kong',
    });
  });

  it('throws INVALID_SIGNUP_TOKEN when verify throws (bad signature / expired / wrong audience)', async () => {
    mockJwt.verify.mockImplementation(() => {
      throw new Error('jwt expired');
    });

    await expect(
      service.signup({
        email: 'user@example.com',
        password: 'Passw0rd!',
        signupToken: 'bad.token',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_SIGNUP_TOKEN' },
    });

    // No user created, no cookie minted — short-circuit at the gate.
    expect(mockUsers.create).not.toHaveBeenCalled();
    expect(mockTrustedDevices.mint).not.toHaveBeenCalled();
  });

  it('throws SIGNUP_TOKEN_EMAIL_MISMATCH when the token email differs from the body email', async () => {
    // Token says one email, body says another — attacker tried to
    // redirect a proof-of-control token to a different identity.
    mockJwt.verify.mockReturnValue({ email: 'alice@example.com' });

    await expect(
      service.signup({
        email: 'attacker@example.com',
        password: 'Passw0rd!',
        signupToken: 'alice-token',
      }),
    ).rejects.toMatchObject({
      response: { code: 'SIGNUP_TOKEN_EMAIL_MISMATCH' },
    });
    expect(mockUsers.create).not.toHaveBeenCalled();
  });

  it('propagates a 409 from UsersService.create on email-race', async () => {
    mockJwt.verify.mockReturnValue({ email: 'race@example.com' });
    mockUsers.create.mockRejectedValue(
      new ConflictException('User with this email already exists'),
    );

    await expect(
      service.signup({
        email: 'race@example.com',
        password: 'Passw0rd!',
        signupToken: 'tok',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    // Cookie should NOT be minted when create fails.
    expect(mockTrustedDevices.mint).not.toHaveBeenCalled();
  });

  it('lowercases + trims the email before comparing with token email', async () => {
    mockJwt.verify.mockReturnValue({ email: 'user@example.com' });
    mockUsers.create.mockResolvedValue(
      makeUser({ id: 'u1', email: 'user@example.com', password: 'h' }),
    );
    mockTrustedDevices.mint.mockResolvedValue('device.tok');
    mockJwt.sign.mockReturnValue('jwt');

    // Body has uppercase + whitespace; service normalises before the
    // email-match check, so this should succeed.
    await expect(
      service.signup({
        email: '  USER@EXAMPLE.COM  ',
        password: 'Passw0rd!',
        signupToken: 'tok',
      }),
    ).resolves.toBeDefined();

    expect(mockUsers.create).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'Passw0rd!',
    });
  });
});

// Phase 9 signIn orchestrator: device-trust gate (cookie OR loginToken)
// + cookie mint + JWT sign. Tests cover the routing matrix between the
// two trust paths plus the new-device rejection.
describe('AuthService.signIn', () => {
  let service: AuthService;
  const mockUsers = { findById: jest.fn() };
  const mockJwt = { sign: jest.fn(), verify: jest.fn() };
  const mockTrustedDevices = {
    validate: jest.fn(),
    mint: jest.fn(),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsers },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  const user = makeUser({ id: 'u1', email: 'a@b.c' });

  it('mints a fresh trusted-device cookie when the existing cookie validates', async () => {
    mockTrustedDevices.validate.mockResolvedValue({ id: 'old-device' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.rawtoken');
    mockJwt.sign.mockReturnValue('session.jwt');

    const result = await service.signIn({
      user,
      cookie: 'old-device.rawtoken',
      loginToken: null,
      userAgent: 'Mozilla/5.0',
    });

    // Cookie path validates against THIS user — passing the user.id.
    expect(mockTrustedDevices.validate).toHaveBeenCalledWith(
      'old-device.rawtoken',
      'u1',
    );
    // Always mint a fresh row — even when the cookie was already valid
    // — so the user walks away with 90-day-fresh trust.
    expect(mockTrustedDevices.mint).toHaveBeenCalledWith('u1', 'Mozilla/5.0');
    expect(result.trustedDeviceCookie).toBe('new-device.rawtoken');
    expect(result.auth.accessToken).toBe('session.jwt');
  });

  it('accepts loginToken (audience login-step-up, sub matches) when no cookie is present', async () => {
    mockJwt.verify.mockReturnValue({ sub: 'u1', email: 'a@b.c' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.token');
    mockJwt.sign.mockReturnValue('session.jwt');

    const result = await service.signIn({
      user,
      cookie: null,
      loginToken: 'step.up.jwt',
      userAgent: null,
    });

    const verifyCalls = mockJwt.verify.mock.calls as [
      string,
      { audience: string },
    ][];
    expect(verifyCalls[0][0]).toBe('step.up.jwt');
    expect(verifyCalls[0][1].audience).toBe('onboarding:login-step-up');
    expect(mockTrustedDevices.mint).toHaveBeenCalledWith('u1', null);
    expect(result.auth.accessToken).toBe('session.jwt');
  });

  it('rejects loginToken when the sub claim does not match this user', async () => {
    // Attacker holds a token earned by proving control of inbox A,
    // submits credentials for account B with that token. Must fail.
    mockJwt.verify.mockReturnValue({ sub: 'OTHER-USER', email: 'a@b.c' });

    await expect(
      service.signIn({
        user,
        cookie: null,
        loginToken: 'wrong.sub.jwt',
        userAgent: null,
      }),
    ).rejects.toMatchObject({
      response: { code: 'NEW_DEVICE_OTP_REQUIRED' },
    });
    expect(mockTrustedDevices.mint).not.toHaveBeenCalled();
  });

  // Cross-phase fix #7: defense-in-depth — both sub AND email claims
  // must match. Without the email check a future refactor that lets
  // `sub` re-bind (admin merge, etc.) could allow cross-user reuse.
  it('rejects loginToken when sub matches but email claim does not', async () => {
    mockJwt.verify.mockReturnValue({ sub: 'u1', email: 'someone-else@b.c' });

    await expect(
      service.signIn({
        user,
        cookie: null,
        loginToken: 'wrong.email.jwt',
        userAgent: null,
      }),
    ).rejects.toMatchObject({
      response: { code: 'NEW_DEVICE_OTP_REQUIRED' },
    });
    expect(mockTrustedDevices.mint).not.toHaveBeenCalled();
  });

  it('rejects with NEW_DEVICE_OTP_REQUIRED when neither cookie nor loginToken is supplied', async () => {
    await expect(
      service.signIn({
        user,
        cookie: null,
        loginToken: null,
        userAgent: null,
      }),
    ).rejects.toMatchObject({
      response: { code: 'NEW_DEVICE_OTP_REQUIRED' },
    });
    expect(mockTrustedDevices.mint).not.toHaveBeenCalled();
  });

  it('rejects when both cookie and loginToken are invalid', async () => {
    mockTrustedDevices.validate.mockResolvedValue(null);
    mockJwt.verify.mockImplementation(() => {
      throw new Error('jwt expired');
    });

    await expect(
      service.signIn({
        user,
        cookie: 'stale.cookie',
        loginToken: 'expired.jwt',
        userAgent: null,
      }),
    ).rejects.toMatchObject({
      response: { code: 'NEW_DEVICE_OTP_REQUIRED' },
    });
  });

  it('proceeds when cookie is invalid but loginToken is valid (fallback path)', async () => {
    mockTrustedDevices.validate.mockResolvedValue(null); // cookie miss
    mockJwt.verify.mockReturnValue({ sub: 'u1', email: 'a@b.c' });
    mockTrustedDevices.mint.mockResolvedValue('fresh.token');
    mockJwt.sign.mockReturnValue('session.jwt');

    const result = await service.signIn({
      user,
      cookie: 'stale.cookie',
      loginToken: 'step.up.jwt',
      userAgent: null,
    });

    // Cookie path checked first but missed; loginToken path picked up.
    expect(mockTrustedDevices.validate).toHaveBeenCalledTimes(1);
    expect(mockJwt.verify).toHaveBeenCalledTimes(1);
    expect(result.trustedDeviceCookie).toBe('fresh.token');
  });

  it('short-circuits on cookie success without verifying loginToken', async () => {
    // Both supplied + cookie valid: no need to verify the loginToken.
    // Saves a JWT verify on the hot path. Test guards against a future
    // refactor that drops the `if (!trusted && loginToken)` gate and
    // accidentally turns the verify into an unconditional call.
    mockTrustedDevices.validate.mockResolvedValue({ id: 'device' });
    mockTrustedDevices.mint.mockResolvedValue('fresh.token');
    mockJwt.sign.mockReturnValue('session.jwt');

    await service.signIn({
      user,
      cookie: 'good.cookie',
      loginToken: 'also.supplied.jwt',
      userAgent: null,
    });

    expect(mockJwt.verify).not.toHaveBeenCalled();
  });

  it('revokes the replaced trusted-device row after minting the fresh one', async () => {
    mockTrustedDevices.validate.mockResolvedValue({ id: 'old-device' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.rawtoken');
    mockJwt.sign.mockReturnValue('session.jwt');

    await service.signIn({
      user,
      cookie: 'old-device.rawtoken',
      loginToken: null,
      userAgent: null,
    });

    // The controller overwrites the browser cookie with the fresh value,
    // so the old row is orphaned — it must be revoked, and only AFTER the
    // fresh mint succeeded (never leave the user with zero live trust).
    expect(mockTrustedDevices.revokeByCookie).toHaveBeenCalledWith(
      'old-device.rawtoken',
      'u1',
    );
    const mintOrder = mockTrustedDevices.mint.mock.invocationCallOrder[0];
    const revokeOrder =
      mockTrustedDevices.revokeByCookie.mock.invocationCallOrder[0];
    expect(mintOrder).toBeLessThan(revokeOrder);
  });

  it('does not attempt a replaced-row revoke when no cookie came in (loginToken path)', async () => {
    mockJwt.verify.mockReturnValue({ sub: 'u1', email: 'a@b.c' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.token');
    mockJwt.sign.mockReturnValue('session.jwt');

    await service.signIn({
      user,
      cookie: null,
      loginToken: 'step.up.jwt',
      userAgent: null,
    });

    expect(mockTrustedDevices.revokeByCookie).not.toHaveBeenCalled();
  });

  it('still signs the user in when the replaced-row revoke fails (best-effort)', async () => {
    mockTrustedDevices.validate.mockResolvedValue({ id: 'old-device' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.rawtoken');
    mockTrustedDevices.revokeByCookie.mockRejectedValue(new Error('db hiccup'));
    mockJwt.sign.mockReturnValue('session.jwt');

    const result = await service.signIn({
      user,
      cookie: 'old-device.rawtoken',
      loginToken: null,
      userAgent: null,
    });

    // The login already succeeded and the fresh cookie is minted — a
    // failed cleanup of the orphaned row must never surface as an error.
    expect(result.auth.accessToken).toBe('session.jwt');
    expect(result.trustedDeviceCookie).toBe('new-device.rawtoken');
  });
});

// Phase 10 loginViaGoogle: mints a trusted-device cookie + signs a session
// JWT without running any device-trust gate (the Google ID-token
// verification at the controller's signInOrSignUp call is itself the
// proof of email control).
describe('AuthService.loginViaGoogle', () => {
  let service: AuthService;
  const mockJwt = { sign: jest.fn() };
  const mockTrustedDevices = {
    mint: jest.fn(),
    validate: jest.fn(),
    revokeAllForUser: jest.fn().mockResolvedValue(undefined),
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: {} },
        { provide: JwtService, useValue: mockJwt },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('mints a fresh trusted-device cookie and returns an auth response', async () => {
    mockTrustedDevices.mint.mockResolvedValue('google.device.token');
    mockJwt.sign.mockReturnValue('google.session.jwt');
    const user = makeUser({ id: 'g-user', email: 'g@example.com' });

    const result = await service.loginViaGoogle({
      user,
      userAgent: 'Mozilla/5.0 (Chrome)',
    });

    // NO device-trust gate — validate is never called on this path.
    expect(mockTrustedDevices.validate).not.toHaveBeenCalled();
    expect(mockTrustedDevices.mint).toHaveBeenCalledWith(
      'g-user',
      'Mozilla/5.0 (Chrome)',
    );
    expect(result.auth.accessToken).toBe('google.session.jwt');
    expect(result.auth.user.id).toBe('g-user');
    expect(result.trustedDeviceCookie).toBe('google.device.token');
  });

  it('passes null userAgent through cleanly when the header was absent', async () => {
    mockTrustedDevices.mint.mockResolvedValue('tok');
    mockJwt.sign.mockReturnValue('jwt');
    const user = makeUser({ id: 'g-user' });

    await service.loginViaGoogle({ user, userAgent: null });

    expect(mockTrustedDevices.mint).toHaveBeenCalledWith('g-user', null);
  });

  it('revokes the replaced trusted-device row when the request carried a cookie', async () => {
    mockTrustedDevices.mint.mockResolvedValue('fresh.token');
    mockJwt.sign.mockReturnValue('jwt');
    const user = makeUser({ id: 'g-user' });

    await service.loginViaGoogle({
      user,
      cookie: 'old-device.rawtoken',
      userAgent: null,
    });

    // Same replaced-row hygiene as signIn: the browser cookie is being
    // overwritten, so the old row (if it belongs to this user) is revoked.
    expect(mockTrustedDevices.revokeByCookie).toHaveBeenCalledWith(
      'old-device.rawtoken',
      'g-user',
    );
  });

  it('skips the replaced-row revoke when no cookie came in', async () => {
    mockTrustedDevices.mint.mockResolvedValue('tok');
    mockJwt.sign.mockReturnValue('jwt');
    const user = makeUser({ id: 'g-user' });

    await service.loginViaGoogle({ user, userAgent: null });

    expect(mockTrustedDevices.revokeByCookie).not.toHaveBeenCalled();
  });
});

// Cross-phase fix #2: per-device logout. **Updated 2026-05-27** —
// industry-norm behaviour: logout does NOT revoke the matching trusted-
// device row + delegates cookie clearing to the controller. Service-
// layer only touches the DB.
describe('AuthService.logout', () => {
  let service: AuthService;
  const mockTrustedDevices = {
    revokeByCookie: jest.fn().mockResolvedValue(false),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: {} },
        { provide: JwtService, useValue: {} },
        { provide: PrismaService, useValue: {} },
        { provide: CaptchaService, useValue: {} },
        { provide: GoogleAuthService, useValue: {} },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: {} },
        { provide: MailService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(AuthService);
  });

  it('does NOT revoke the trusted-device row (industry-norm: keep trust across sign-in/sign-out)', async () => {
    // Regression guard for the 2026-05-27 design change. Earlier
    // behaviour revoked the row on every logout, which forced re-OTP
    // on the next sign-in even on the same device. The current
    // contract keeps device trust intact; only sign-out-other-sessions
    // / password-reset / change-password revoke trust.
    await service.logout('u1');

    expect(mockTrustedDevices.revokeByCookie).not.toHaveBeenCalled();
  });

  it('resolves cleanly with just a userId (no cookie / response params)', async () => {
    await expect(service.logout('u1')).resolves.toBeUndefined();
    expect(mockTrustedDevices.revokeByCookie).not.toHaveBeenCalled();
  });

  it('repeated logouts never revoke — guards against future regression', async () => {
    // Defence-in-depth: explicit assertion that no implementation
    // detail in the logout path accidentally reaches into TrustedDevice
    // revocation. If someone reintroduces `revokeByCookie` here, this
    // test fails immediately.
    await service.logout('u1');
    await service.logout('u2');
    await service.logout('u3');
    expect(mockTrustedDevices.revokeByCookie).not.toHaveBeenCalled();
  });
});
