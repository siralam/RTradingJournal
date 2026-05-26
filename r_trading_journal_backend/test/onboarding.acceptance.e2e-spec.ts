/**
 * Onboarding-flow acceptance tests (Phase 11 — slim controller-only
 * harness per ONBOARDING_REVAMP_PROGRESS.md).
 *
 * Wires AuthController through the full Nest + Fastify pipeline so we
 * can assert the things unit tests CAN'T catch:
 *
 *   1. ValidationPipe + @Transform decorators actually run on incoming
 *      bodies (whitespace email normalised, malformed payload → 400).
 *   2. Wire-format 401 bodies carry the documented `code` /
 *      `attemptsLeft` / `lockedUntil` fields.
 *   3. `Set-Cookie` header is actually written on successful signup /
 *      login (the `reply.setCookie` invocation we verified at unit
 *      level in auth.controller.spec.ts actually reaches the wire).
 *
 * Scope is deliberately narrow: we mock every downstream service so
 * the test is hermetic (no Postgres / Redis / external network).
 * Service-layer behaviour is covered exhaustively by
 * auth.service.spec.ts (550+ unit tests). What we add here is the
 * framework-integration layer.
 *
 * Why NOT bootstrap AppModule:
 * - StockRefreshService / CryptoRefreshService have `onModuleInit`
 *   hooks that hit Finnhub / CoinGecko on bootstrap. Jest never exits
 *   because those scheduled tasks keep running.
 * - The full real-DB e2e harness (Postgres test database, fixture
 *   reset, scheduled-job isolation) is a separate infrastructure
 *   build-out, tracked under the existing "real-DB test harness" P3
 *   TODO. When that lands, this file gets extended; for now we hit
 *   the load-bearing assertions with mocks.
 */
import { Test, TestingModule } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule, seconds } from '@nestjs/throttler';
import fastifyCookie from '@fastify/cookie';
import * as bcrypt from 'bcrypt';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { GoogleAuthService } from '../src/auth/google-auth.service';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { UsersService } from '../src/users/users.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { CaptchaService } from '../src/auth/captcha/captcha.service';
import { TrustedDeviceService } from '../src/auth/trusted-device/trusted-device.service';
import { EmailOtpService } from '../src/auth/email-otp/email-otp.service';
import { MailService } from '../src/mail/mail.service';

// ---------------------------------------------------------------------------
// Mocks. Hand-rolled because the in-memory DB / Prisma surface we'd otherwise
// need is far larger than the assertions actually require. The trade-off
// (mocked services) means the e2e harness verifies the FRAMEWORK INTEGRATION
// only — wiring, validation pipes, response shaping. The service-internal
// state machines are covered by auth.service.spec.ts.
// ---------------------------------------------------------------------------

const mockUsersService = {
  findByEmail: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  revokeOtherSessions: jest.fn(),
};

const mockPrisma = {
  user: { findUnique: jest.fn(), update: jest.fn() },
  userIdentity: { findMany: jest.fn() },
  trustedDevice: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  emailVerificationCode: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockCaptcha = { verify: jest.fn() };

const mockTrustedDevices = {
  validate: jest.fn(),
  mint: jest.fn(),
  revoke: jest.fn(),
};

const mockEmailOtp = { start: jest.fn(), verify: jest.fn() };

const mockMail = {
  send: jest.fn(),
  sendEmailOtp: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
};

const mockGoogleAuth = {
  signInOrSignUp: jest.fn(),
  linkToUser: jest.fn(),
  unlinkFromUser: jest.fn(),
  verifyAndMatchLinkedUser: jest.fn(),
};

const mockPasswordReset = {
  requestReset: jest.fn(),
  resetPassword: jest.fn(),
};

describe('Onboarding acceptance — controller-only e2e through Fastify', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        PassportModule,
        JwtModule.register({
          secret: 'test-jwt-secret',
          signOptions: { expiresIn: '1h' },
        }),
        // Throttle module must be present because @UseGuards(ThrottlerGuard)
        // on controllers tries to inject ThrottlerStorage / Reflector. Use
        // generous limits — we run requests sequentially so we never trip
        // them.
        ThrottlerModule.forRoot({
          throttlers: [{ name: 'short', ttl: seconds(60), limit: 1000 }],
        }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        JwtStrategy,
        { provide: UsersService, useValue: mockUsersService },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaptchaService, useValue: mockCaptcha },
        { provide: TrustedDeviceService, useValue: mockTrustedDevices },
        { provide: EmailOtpService, useValue: mockEmailOtp },
        { provide: MailService, useValue: mockMail },
        { provide: GoogleAuthService, useValue: mockGoogleAuth },
        { provide: PasswordResetService, useValue: mockPasswordReset },
      ],
    }).compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ trustProxy: true }),
    );
    // Mirror main.ts: register cookie parser + ValidationPipe with
    // transform:true (the latter is load-bearing — @Transform decorators
    // on DTOs only fire when the global pipe has transform enabled).
    await app.register(fastifyCookie, { secret: 'test-cookie-secret' });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  // Helper: typed inject through Fastify's HTTP injection API so we don't
  // need a network port. Returns the raw FastifyReply for header/body
  // assertions.
  const inject = (params: {
    method: 'POST' | 'GET' | 'DELETE';
    url: string;
    payload?: unknown;
    headers?: Record<string, string>;
  }): Promise<{
    statusCode: number;
    body: string;
    headers: Record<string, string | string[] | undefined>;
  }> =>
    (
      app.getHttpAdapter().getInstance() as {
        inject: (opts: unknown) => Promise<{
          statusCode: number;
          body: string;
          headers: Record<string, string | string[] | undefined>;
        }>;
      }
    ).inject(params);

  // -------------------------------------------------------------------------
  // Test 1: ValidationPipe + @Transform end-to-end on /auth/email-status.
  //
  // Asserts that:
  //   - Whitespace + uppercase email is normalised by @Transform BEFORE
  //     @IsEmail runs, so the value the service receives is already
  //     lowercased + trimmed.
  //   - The response is the documented `{ path: 'otp' }` (unknown email
  //     branch — mockPrisma returns null).
  // -------------------------------------------------------------------------
  it('email-status: @Transform normalises whitespace+case before the service receives the body', async () => {
    mockCaptcha.verify.mockResolvedValue({ ok: true });
    mockPrisma.user.findUnique.mockResolvedValue(null);

    const res = await inject({
      method: 'POST',
      url: '/auth/email-status',
      payload: {
        email: '  USER@EXAMPLE.COM  ',
        captchaToken: 'tok',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ path: 'otp' });

    // The Prisma findUnique was called with the LOWERCASED email — proves
    // @Transform ran before the value reached the service.
    const findCalls = mockPrisma.user.findUnique.mock.calls as [
      { where: { email: string } },
    ][];
    expect(findCalls[0][0].where.email).toBe('user@example.com');
  });

  // -------------------------------------------------------------------------
  // Test 2: DTO validation rejects malformed payloads at the wire boundary.
  // -------------------------------------------------------------------------
  it('email-otp/verify: rejects a malformed code with 400 (DTO @Matches regex enforced)', async () => {
    const res = await inject({
      method: 'POST',
      url: '/auth/email-otp/verify',
      payload: {
        email: 'user@example.com',
        code: 'NOT-DIGITS', // fails @Matches(/^\d{6}$/)
      },
    });

    expect(res.statusCode).toBe(400);
    expect(mockEmailOtp.verify).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Test 3: Wire-format 401 body for OTP verification failures carries the
  // documented `code` field.
  // -------------------------------------------------------------------------
  it('email-otp/verify: surfaces OTP_LOCKED with lockedUntil ISO string on locked outcome', async () => {
    const lockedUntil = new Date('2026-12-01T00:00:00.000Z');
    mockEmailOtp.verify.mockResolvedValue({
      ok: false,
      reason: 'LOCKED',
      lockedUntil,
    });

    const res = await inject({
      method: 'POST',
      url: '/auth/email-otp/verify',
      payload: { email: 'user@example.com', code: '000000' },
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    expect(body.code).toBe('OTP_LOCKED');
    expect(body.lockedUntil).toBe(lockedUntil.toISOString());
  });

  // -------------------------------------------------------------------------
  // Test 4: Set-Cookie header is actually written on successful /auth/login
  // through Fastify's reply.setCookie. Catches a regression where the
  // controller's setCookie call wires correctly at the unit-test layer
  // but fails to propagate to the HTTP response.
  // -------------------------------------------------------------------------
  it('login: writes Set-Cookie with r_tj_td on successful sign-in', async () => {
    const storedHash = await bcrypt.hash('Right!Passw0rd', 4);
    const user = {
      id: 'u1',
      email: 'alice@example.com',
      password: storedHash,
      name: 'Alice',
      failedLoginAttempts: 0,
      lockedUntil: null,
      passwordChangedAt: new Date('2026-01-01T00:00:00Z'),
      sessionsRevokedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    };
    mockUsersService.findByEmail.mockResolvedValue(user);
    // Trusted-device cookie validates → device-trust gate passes.
    mockTrustedDevices.validate.mockResolvedValue({ id: 'old-device' });
    mockTrustedDevices.mint.mockResolvedValue('new-device.rawtoken');

    const res = await inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'alice@example.com', password: 'Right!Passw0rd' },
      headers: { cookie: 'r_tj_td=old-device.rawtoken' },
    });

    expect(res.statusCode).toBe(201); // POST default — no @HttpCode(200)
    const cookies = res.headers['set-cookie'];
    expect(cookies).toBeDefined();
    const cookieStr = Array.isArray(cookies) ? cookies.join('\n') : cookies;
    expect(cookieStr).toContain('r_tj_td=new-device.rawtoken');
    expect(cookieStr).toContain('HttpOnly');
    expect(cookieStr).toContain('SameSite=Lax');
    expect(cookieStr).toContain('Path=/');
    // 90-day Max-Age (seconds).
    expect(cookieStr).toContain('Max-Age=7776000');
  });

  // -------------------------------------------------------------------------
  // Test 5: Wire-format 401 body for failed login carries attemptsLeft so
  // the SPA can render the "n attempts remaining" banner.
  // -------------------------------------------------------------------------
  it('login: returns 401 + attemptsLeft on wrong password (counter incremented through ValidationPipe)', async () => {
    const storedHash = await bcrypt.hash('Right!Passw0rd', 4);
    mockUsersService.findByEmail.mockResolvedValue({
      id: 'u1',
      email: 'alice@example.com',
      password: storedHash,
      name: 'Alice',
      failedLoginAttempts: 2,
      lockedUntil: null,
      passwordChangedAt: new Date('2026-01-01T00:00:00Z'),
      sessionsRevokedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    });
    mockPrisma.user.update.mockResolvedValue({});

    const res = await inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: 'alice@example.com', password: 'WRONG' },
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body) as Record<string, unknown>;
    // 5 - (2 + 1) = 2 remaining.
    expect(body.attemptsLeft).toBe(2);
    // No `code` field on generic invalid credentials — only the locked
    // / use_google / new-device variants carry a code.
    expect(body.code).toBeUndefined();
    // No cookie issued on failure.
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});
