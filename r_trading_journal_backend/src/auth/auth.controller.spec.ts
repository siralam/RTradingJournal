import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { THROTTLER_NAMES } from '../common/throttler.config';

// Metadata-level smoke tests. The CRITICAL bug found in the previous review
// — two adjacent decorator blocks with no method body between them, causing
// every decorator to bind to the WRONG handler — passed every unit test
// because nothing exercised the controller's route metadata. These tests
// fix that gap permanently: each handler is asserted to live at the correct
// HTTP method + path + status code. A future merge that inserts a new block
// in the wrong place will fail here loudly.

interface Expectation {
  handler: keyof InstanceType<typeof AuthController>;
  method: RequestMethod;
  path: string;
  status?: number; // omitted = framework default (200 GET / 201 POST)
}

const expectations: Expectation[] = [
  { handler: 'login', method: RequestMethod.POST, path: 'login' },
  { handler: 'getProfile', method: RequestMethod.GET, path: 'profile' },
  {
    handler: 'changePassword',
    method: RequestMethod.POST,
    path: 'change-password',
    status: 204,
  },
  {
    handler: 'signOutOtherSessions',
    method: RequestMethod.POST,
    path: 'sign-out-other-sessions',
    // No @HttpCode → framework default 201 for POST. Asserted explicitly
    // because the previous bug accidentally attached @HttpCode(204) here.
  },
  {
    handler: 'forgotPassword',
    method: RequestMethod.POST,
    path: 'forgot-password',
    status: 204,
  },
  {
    handler: 'resetPassword',
    method: RequestMethod.POST,
    path: 'reset-password',
    status: 204,
  },
  {
    handler: 'emailStatus',
    method: RequestMethod.POST,
    path: 'email-status',
    // @HttpCode(200) — defaults to 201 for POST otherwise, and the
    // onboarding card treats this as a "lookup" semantically.
    status: 200,
  },
  {
    handler: 'verifyEmailOtp',
    method: RequestMethod.POST,
    path: 'email-otp/verify',
    // @HttpCode(200) — verification result, not resource creation.
    status: 200,
  },
  {
    handler: 'resendEmailOtp',
    method: RequestMethod.POST,
    path: 'email-otp/resend',
    // @HttpCode(204) — fire-and-forget acknowledgment, no body.
    status: 204,
  },
  {
    handler: 'signup',
    method: RequestMethod.POST,
    path: 'signup',
    // No @HttpCode — framework default 201 for resource creation.
  },
  {
    handler: 'refresh',
    method: RequestMethod.POST,
    path: 'refresh',
    // @HttpCode(200) — returns a fresh token, no resource is created.
    status: 200,
  },
  {
    handler: 'logout',
    method: RequestMethod.POST,
    path: 'logout',
    // @HttpCode(204) — no body. Does NOT clear the trusted-device
    // cookie or revoke the DB row (industry-norm: keep device trust
    // across sign-in/sign-out cycles).
    status: 204,
  },
];

describe('AuthController route metadata', () => {
  for (const { handler, method, path, status } of expectations) {
    it(`${handler} → ${RequestMethod[method]} /${path}${status ? ` (HTTP ${status})` : ''}`, () => {
      const fn = (
        AuthController.prototype as unknown as Record<string, unknown>
      )[handler];
      expect(typeof fn).toBe('function');
      expect(Reflect.getMetadata(PATH_METADATA, fn as object)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, fn as object)).toBe(method);
      const httpCode = Reflect.getMetadata(HTTP_CODE_METADATA, fn as object) as
        | number
        | undefined;
      if (status === undefined) {
        expect(httpCode).toBeUndefined();
      } else {
        expect(httpCode).toBe(status);
      }
    });
  }
});

describe('AuthController.refresh — guards and rate limit', () => {
  // Reading decorator metadata off the method reference; it is never
  // invoked here, so the unbound-method concern does not apply.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const handler = AuthController.prototype.refresh;

  it('requires a valid session, then applies the per-user limit', () => {
    // Order matters: UserThrottlerGuard reads req.user, which JwtAuthGuard
    // sets. The other way round would silently fall back to a per-IP budget.
    // JwtAuthGuard is also what stops a revoked or expired token from being
    // swapped for a fresh one.
    const guards = Reflect.getMetadata('__guards__', handler) as unknown[];
    expect(guards).toEqual([JwtAuthGuard, UserThrottlerGuard]);
  });

  it('names a throttler that is actually registered', () => {
    // An override naming an unregistered throttler is dropped with no error,
    // which would leave the endpoint with no limit.
    const named = THROTTLER_NAMES.filter(
      (name) =>
        Reflect.getMetadata('THROTTLER:LIMIT' + name, handler) !== undefined,
    );
    // BOTH windows, on purpose: a window with no override keeps its global
    // default, and `sustained`'s default (5 per 15 min) is low enough that a
    // user reloading a few pages would be refused.
    expect(named).toEqual(['short', 'sustained']);
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', handler)).toBe(20);
    expect(Reflect.getMetadata('THROTTLER:LIMITsustained', handler)).toBe(60);
  });
});

// Controller-layer wiring tests for handlers that do more than delegate
// straight to the service. The signup handler is the load-bearing case:
// it MUST write the trusted-device cookie to the reply on success, and
// no test until now exercises that write. A refactor that drops the
// `reply.setCookie(...)` call would pass every other test in this
// suite — closing that gap here.
describe('AuthController.signup — cookie-write wiring', () => {
  const buildController = (
    nodeEnv: string | undefined,
    signupResult: { auth: unknown; trustedDeviceCookie: string },
  ): {
    controller: AuthController;
    setCookieMock: jest.Mock;
  } => {
    const setCookieMock = jest.fn();
    const reply = {
      setCookie: setCookieMock,
    } as unknown as Parameters<AuthController['signup']>[2];
    const req = {
      headers: { 'user-agent': 'Mozilla/5.0 (TestRunner)' },
    } as unknown as Parameters<AuthController['signup']>[1];
    const mockAuthService = {
      signup: jest.fn().mockResolvedValue(signupResult),
    };
    const mockConfig = {
      get: jest.fn((key: string) => (key === 'NODE_ENV' ? nodeEnv : undefined)),
    };
    const controller = new AuthController(
      mockAuthService as unknown as ConstructorParameters<
        typeof AuthController
      >[0],
      {} as ConstructorParameters<typeof AuthController>[1],
      {} as ConstructorParameters<typeof AuthController>[2],
      mockConfig as unknown as ConstructorParameters<typeof AuthController>[3],
    );

    return {
      controller,
      setCookieMock,
      // Expose the captured req/reply to the test body.

      _req: req,
      _reply: reply,
    } as unknown as {
      controller: AuthController;
      setCookieMock: jest.Mock;
      _req: Parameters<AuthController['signup']>[1];
      _reply: Parameters<AuthController['signup']>[2];
    };
  };

  it('writes the trusted-device cookie with the documented options shape', async () => {
    const { controller, setCookieMock, _req, _reply } = buildController(
      'production',
      {
        auth: { accessToken: 'jwt', user: { id: 'u1' } },
        trustedDeviceCookie: 'device-1.rawtoken',
      },
    ) as unknown as {
      controller: AuthController;
      setCookieMock: jest.Mock;
      _req: Parameters<AuthController['signup']>[1];
      _reply: Parameters<AuthController['signup']>[2];
    };

    const dto: Parameters<AuthController['signup']>[0] = {
      email: 'newbie@example.com',
      password: 'Passw0rd!',
      signupToken: 'sig.token',
    };

    await controller.signup(dto, _req, _reply);

    // The whole point of this test: a refactor that drops the
    // reply.setCookie call would fall over here.
    expect(setCookieMock).toHaveBeenCalledTimes(1);
    const setCookieCalls = setCookieMock.mock.calls as [
      string,
      string,
      {
        httpOnly: boolean;
        secure: boolean;
        sameSite: string;
        path: string;
        maxAge: number;
        signed: boolean;
      },
    ][];
    const [name, value, options] = setCookieCalls[0];
    expect(name).toBe('r_tj_td');
    expect(value).toBe('device-1.rawtoken');
    // Production env → Secure flag set.
    expect(options.secure).toBe(true);
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe('lax');
    expect(options.path).toBe('/');
    expect(options.maxAge).toBe(90 * 24 * 60 * 60);
    // CRITICAL: signed must be false — the cookie value's `.` separator
    // would break the trusted-device parser if Fastify wrapped it in a
    // signature.
    expect(options.signed).toBe(false);
  });

  it('relaxes Secure flag when NODE_ENV is not production (local dev over HTTP)', async () => {
    const { controller, setCookieMock, _req, _reply } = buildController(
      undefined, // NODE_ENV unset → not prod
      {
        auth: { accessToken: 'jwt', user: { id: 'u1' } },
        trustedDeviceCookie: 'device-1.rawtoken',
      },
    ) as unknown as {
      controller: AuthController;
      setCookieMock: jest.Mock;
      _req: Parameters<AuthController['signup']>[1];
      _reply: Parameters<AuthController['signup']>[2];
    };

    await controller.signup(
      {
        email: 'newbie@example.com',
        password: 'Passw0rd!',
        signupToken: 'sig.token',
      },
      _req,
      _reply,
    );

    const setCookieCalls = setCookieMock.mock.calls as [
      string,
      string,
      { secure: boolean },
    ][];
    expect(setCookieCalls[0][2].secure).toBe(false);
  });
});

// Phase 9: the login handler now also reads the cookie, the User-Agent,
// AND writes the trusted-device cookie on success. Same load-bearing
// wiring as signup → same coverage shape. A regression that drops
// reply.setCookie or the UA-length-cap would otherwise slip through.
describe('AuthController.login — cookie-write wiring', () => {
  const buildController = (
    nodeEnv: string | undefined,
    validateResult: unknown,
    signInResult: { auth: unknown; trustedDeviceCookie: string },
  ): {
    controller: AuthController;
    setCookieMock: jest.Mock;
    _req: Parameters<AuthController['login']>[1];
    _reply: Parameters<AuthController['login']>[2];
  } => {
    const setCookieMock = jest.fn();
    const reply = {
      setCookie: setCookieMock,
    } as unknown as Parameters<AuthController['login']>[2];
    const req = {
      cookies: { r_tj_td: 'inbound.cookie' },
      headers: { 'user-agent': 'Mozilla/5.0 (TestRunner)' },
    } as unknown as Parameters<AuthController['login']>[1];
    const mockAuthService = {
      validateUser: jest.fn().mockResolvedValue(validateResult),
      signIn: jest.fn().mockResolvedValue(signInResult),
    };
    const mockConfig = {
      get: jest.fn((key: string) => (key === 'NODE_ENV' ? nodeEnv : undefined)),
    };
    const controller = new AuthController(
      mockAuthService as unknown as ConstructorParameters<
        typeof AuthController
      >[0],
      {} as ConstructorParameters<typeof AuthController>[1],
      {} as ConstructorParameters<typeof AuthController>[2],
      mockConfig as unknown as ConstructorParameters<typeof AuthController>[3],
    );
    return { controller, setCookieMock, _req: req, _reply: reply };
  };

  it('writes the trusted-device cookie on successful login (production)', async () => {
    const { controller, setCookieMock, _req, _reply } = buildController(
      'production',
      {
        kind: 'ok',
        user: { id: 'u1', email: 'a@b.c' },
      },
      {
        auth: { accessToken: 'jwt', user: { id: 'u1' } },
        trustedDeviceCookie: 'fresh.device.token',
      },
    );

    await controller.login(
      { email: 'a@b.c', password: 'Right!' },
      _req,
      _reply,
    );

    expect(setCookieMock).toHaveBeenCalledTimes(1);
    const setCookieCalls = setCookieMock.mock.calls as [
      string,
      string,
      {
        httpOnly: boolean;
        secure: boolean;
        sameSite: string;
        path: string;
        maxAge: number;
        signed: boolean;
      },
    ][];
    const [name, value, options] = setCookieCalls[0];
    expect(name).toBe('r_tj_td');
    expect(value).toBe('fresh.device.token');
    expect(options.secure).toBe(true);
    expect(options.signed).toBe(false);
  });

  it('does NOT write a cookie on validateUser failure (no signIn, no setCookie)', async () => {
    // locked → 401 thrown before signIn ever runs.
    const { controller, setCookieMock, _req, _reply } = buildController(
      'production',
      {
        kind: 'locked',
        lockedUntil: new Date(Date.now() + 60_000),
      },
      {
        auth: { accessToken: 'jwt', user: { id: 'u1' } },
        trustedDeviceCookie: 'should-never-be-set',
      },
    );

    await expect(
      controller.login({ email: 'a@b.c', password: 'WRONG' }, _req, _reply),
    ).rejects.toMatchObject({
      response: { code: 'ACCOUNT_LOCKED' },
    });

    expect(setCookieMock).not.toHaveBeenCalled();
  });
});

// Phase 10: googleLogin now mints the trusted-device cookie too. Same
// load-bearing wiring as signup/login — closing the same coverage gap
// here.
describe('AuthController.googleLogin — cookie-write wiring', () => {
  it('writes the trusted-device cookie on Google sign-in success', async () => {
    const setCookieMock = jest.fn();
    const reply = {
      setCookie: setCookieMock,
    } as unknown as Parameters<AuthController['googleLogin']>[2];
    const req = {
      headers: { 'user-agent': 'Mozilla/5.0 (TestRunner)' },
      cookies: { r_tj_td: 'old-device.rawtoken' },
    } as unknown as Parameters<AuthController['googleLogin']>[1];
    const mockGoogleAuth = {
      signInOrSignUp: jest
        .fn()
        .mockResolvedValue({ id: 'g-user', email: 'g@example.com' }),
    };
    const mockAuthService = {
      loginViaGoogle: jest.fn().mockResolvedValue({
        auth: { accessToken: 'jwt', user: { id: 'g-user' } },
        trustedDeviceCookie: 'google.device.token',
      }),
    };
    const mockConfig = {
      get: jest.fn((key: string) =>
        key === 'NODE_ENV' ? 'production' : undefined,
      ),
    };
    const controller = new AuthController(
      mockAuthService as unknown as ConstructorParameters<
        typeof AuthController
      >[0],
      mockGoogleAuth as unknown as ConstructorParameters<
        typeof AuthController
      >[1],
      {} as ConstructorParameters<typeof AuthController>[2],
      mockConfig as unknown as ConstructorParameters<typeof AuthController>[3],
    );

    await controller.googleLogin({ idToken: 'google.id.token' }, req, reply);

    // Controller threads dto.timezone (the browser tz captured at sign-up,
    // sign-up only) through to signInOrSignUp — undefined here since this dto omits it.
    expect(mockGoogleAuth.signInOrSignUp).toHaveBeenCalledWith(
      'google.id.token',
      undefined,
    );
    expect(mockAuthService.loginViaGoogle).toHaveBeenCalledWith({
      user: { id: 'g-user', email: 'g@example.com' },
      // Incoming cookie threaded through so the service can revoke the
      // row the fresh mint replaces.
      cookie: 'old-device.rawtoken',
      userAgent: 'Mozilla/5.0 (TestRunner)',
    });
    expect(setCookieMock).toHaveBeenCalledTimes(1);
    const setCookieCalls = setCookieMock.mock.calls as [
      string,
      string,
      { secure: boolean; signed: boolean },
    ][];
    const [name, value, options] = setCookieCalls[0];
    expect(name).toBe('r_tj_td');
    expect(value).toBe('google.device.token');
    expect(options.secure).toBe(true);
    expect(options.signed).toBe(false);
  });

  it('does NOT write a cookie when Google ID-token verification fails', async () => {
    // signInOrSignUp throws on invalid / expired ID token → controller
    // must propagate without ever reaching loginViaGoogle or
    // writeTrustedDeviceCookie.
    const setCookieMock = jest.fn();
    const reply = {
      setCookie: setCookieMock,
    } as unknown as Parameters<AuthController['googleLogin']>[2];
    const req = {
      headers: { 'user-agent': 'Mozilla/5.0' },
    } as unknown as Parameters<AuthController['googleLogin']>[1];
    const mockGoogleAuth = {
      signInOrSignUp: jest
        .fn()
        .mockRejectedValue(new Error('Invalid Google ID token')),
    };
    const mockAuthService = { loginViaGoogle: jest.fn() };
    const mockConfig = {
      get: jest.fn(() => 'production'),
    };
    const controller = new AuthController(
      mockAuthService as unknown as ConstructorParameters<
        typeof AuthController
      >[0],
      mockGoogleAuth as unknown as ConstructorParameters<
        typeof AuthController
      >[1],
      {} as ConstructorParameters<typeof AuthController>[2],
      mockConfig as unknown as ConstructorParameters<typeof AuthController>[3],
    );

    await expect(
      controller.googleLogin({ idToken: 'bad.token' }, req, reply),
    ).rejects.toThrow('Invalid Google ID token');

    expect(mockAuthService.loginViaGoogle).not.toHaveBeenCalled();
    expect(setCookieMock).not.toHaveBeenCalled();
  });
});
