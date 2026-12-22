import {
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerException } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisModule } from '../../redis/redis.module';
import { RedisService } from '../../redis/redis.service';
import { ResilientThrottlerStorage } from '../../redis/resilient-throttler-storage';
import { generateApiToken } from '../api-token-crypto';
import { ApiTokensModule } from '../api-tokens.module';
import { ApiTokensService } from '../api-tokens.service';
import {
  ALLOW_API_TOKEN_KEY,
  AllowApiToken,
} from '../decorators/allow-api-token.decorator';
import {
  API_TOKEN_INVALID_IP_LIMIT,
  API_TOKEN_IP_CEILING,
  API_TOKEN_RATE_LIMIT,
  JwtOrApiTokenGuard,
} from './jwt-or-api-token.guard';

@Controller('dummy')
@UseGuards(JwtOrApiTokenGuard)
class DummyController {
  @Get('allowed')
  @AllowApiToken('portfolio:read')
  allowed(this: void) {
    return 'ok';
  }

  @Get('blocked')
  blocked(this: void) {
    return 'nope';
  }
}

// Even if raw metadata is attached at the class level, the guard must ignore it
// and require method-level opt-in.
@Controller('class-level')
@SetMetadata(ALLOW_API_TOKEN_KEY, 'portfolio:read')
@UseGuards(JwtOrApiTokenGuard)
class ClassLevelMetadataController {
  @Get('unmarked')
  unmarked(this: void) {
    return 'nope';
  }
}

function makeStorage(): ResilientThrottlerStorage {
  const redis = {
    nativeClient: null,
    isAvailable: false,
  } as unknown as RedisService;
  return new ResilientThrottlerStorage(redis);
}

function makeMockApiTokensService() {
  const validateToken = jest.fn();
  const recordLastUsed = jest.fn();
  const service = {
    validateToken,
    recordLastUsed,
  } as unknown as ApiTokensService;
  return { service, validateToken, recordLastUsed };
}

function makeContext(
  handler: (...args: unknown[]) => unknown,
  headers: Record<string, string | undefined>,
  ip = '127.0.0.1',
  controllerClass: unknown = DummyController,
): {
  context: ExecutionContext;
  req: Record<string, unknown>;
  replyHeaders: Record<string, string>;
} {
  const req: Record<string, unknown> = { headers, ip };
  const replyHeaders: Record<string, string> = {};
  const reply = {
    header: (name: string, value: string) => {
      replyHeaders[name] = value;
      return reply;
    },
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => reply,
    }),
    getHandler: () => handler,
    getClass: () => controllerClass,
  } as unknown as ExecutionContext;
  return { context, req, replyHeaders };
}

describe('JwtOrApiTokenGuard', () => {
  let storage: ResilientThrottlerStorage;

  beforeEach(() => {
    storage = makeStorage();
  });

  afterEach(() => {
    storage.onApplicationShutdown();
    jest.restoreAllMocks();
  });

  it('resolves cleanly via NestJS DI inside ApiTokensModule', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, RedisModule, ApiTokensModule],
      controllers: [DummyController],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(RedisService)
      .useValue({ nativeClient: null, isAvailable: false })
      .overrideProvider(ResilientThrottlerStorage)
      .useValue(storage)
      .compile();

    const guard = moduleRef.get(JwtOrApiTokenGuard);
    expect(guard).toBeInstanceOf(JwtOrApiTokenGuard);
    expect(guard).toBeInstanceOf(JwtAuthGuard);
    await moduleRef.close();
  });

  it('delegates JWTs and missing Authorization headers to JwtAuthGuard and stamps authMethod=jwt', async () => {
    const { service, validateToken } = makeMockApiTokensService();
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);
    const superSpy = jest
      .spyOn(JwtAuthGuard.prototype, 'canActivate')
      .mockResolvedValue(true);

    const jwtCtx = makeContext(DummyController.prototype.allowed, {
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.a.b',
    });
    expect(await guard.canActivate(jwtCtx.context)).toBe(true);
    expect(jwtCtx.req.authMethod).toBe('jwt');

    const missingCtx = makeContext(DummyController.prototype.allowed, {});
    expect(await guard.canActivate(missingCtx.context)).toBe(true);
    expect(missingCtx.req.authMethod).toBe('jwt');

    expect(superSpy).toHaveBeenCalledTimes(2);
    expect(validateToken).not.toHaveBeenCalled();
  });

  it('authenticates a valid rtj_ token with matching scope, populates req.user, and stamps lastUsedAt', async () => {
    const generated = generateApiToken();
    const user = { id: 'user-1', email: 'owner@example.com' } as User;
    const { service, validateToken, recordLastUsed } =
      makeMockApiTokensService();
    validateToken.mockResolvedValue({
      user,
      token: {
        id: 'tok-1',
        scopes: ['portfolio:read'],
        lastUsedAt: null,
      },
    });
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);

    const { context, req } = makeContext(DummyController.prototype.allowed, {
      authorization: `Bearer ${generated.plaintextToken}`,
    });

    expect(await guard.canActivate(context)).toBe(true);
    expect(req.user).toEqual(user);
    expect(req.authMethod).toBe('api-token');
    expect(req.apiTokenId).toBe('tok-1');
    expect(recordLastUsed).toHaveBeenCalledWith('tok-1', null);
  });

  it('fails closed with 403 for unmarked handlers, class-level metadata, missing scope, or unknown DB scopes', async () => {
    const generated = generateApiToken();
    const user = { id: 'user-1', email: 'owner@example.com' } as User;
    const { service, validateToken, recordLastUsed } =
      makeMockApiTokensService();
    validateToken.mockResolvedValue({
      user,
      token: {
        id: 'tok-1',
        scopes: ['export:read', 'bogus:scope'],
        lastUsedAt: null,
      },
    });
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);

    const blockedCtx = makeContext(DummyController.prototype.blocked, {
      authorization: `Bearer ${generated.plaintextToken}`,
    });
    await expect(guard.canActivate(blockedCtx.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Class-level metadata must NOT opt handlers in.
    const classLevelCtx = makeContext(
      ClassLevelMetadataController.prototype.unmarked,
      { authorization: `Bearer ${generated.plaintextToken}` },
      '127.0.0.1',
      ClassLevelMetadataController,
    );
    await expect(
      guard.canActivate(classLevelCtx.context),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Missing required scope (has export:read + bogus:scope, needs portfolio:read) -> 403
    const wrongScopeCtx = makeContext(DummyController.prototype.allowed, {
      authorization: `Bearer ${generated.plaintextToken}`,
    });
    await expect(
      guard.canActivate(wrongScopeCtx.context),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(recordLastUsed).not.toHaveBeenCalled();
  });

  it('throttles validly-formatted unknown tokens after 30 failures and blocks subsequent requests BEFORE hitting Postgres', async () => {
    const { service, validateToken } = makeMockApiTokensService();
    validateToken.mockResolvedValue(null);
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);

    for (let i = 0; i < API_TOKEN_INVALID_IP_LIMIT.limit; i += 1) {
      const fake = generateApiToken();
      const { context } = makeContext(
        DummyController.prototype.allowed,
        { authorization: `Bearer ${fake.plaintextToken}` },
        '10.0.0.5',
      );
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    }

    // Attempt limit + 1 trips the invalid-IP throttle and emits Retry-After.
    const tripFake = generateApiToken();
    const tripCtx = makeContext(
      DummyController.prototype.allowed,
      { authorization: `Bearer ${tripFake.plaintextToken}` },
      '10.0.0.5',
    );
    await expect(guard.canActivate(tripCtx.context)).rejects.toBeInstanceOf(
      ThrottlerException,
    );
    expect(Number(tripCtx.replyHeaders['Retry-After'])).toBeGreaterThanOrEqual(
      1,
    );

    const callsWhenTripped = validateToken.mock.calls.length;

    // Subsequent attempts during the block window MUST fail with 429 BEFORE touching Postgres.
    const afterFake = generateApiToken();
    const afterCtx = makeContext(
      DummyController.prototype.allowed,
      { authorization: `Bearer ${afterFake.plaintextToken}` },
      '10.0.0.5',
    );
    await expect(guard.canActivate(afterCtx.context)).rejects.toBeInstanceOf(
      ThrottlerException,
    );
    expect(validateToken).toHaveBeenCalledTimes(callsWhenTripped);
  });

  it('enforces pre-DB per-IP ceiling across distinct valid tokens (hit 241 -> 429)', async () => {
    const user = { id: 'user-1', email: 'owner@example.com' } as User;
    const { service, validateToken } = makeMockApiTokensService();
    let idx = 0;
    validateToken.mockImplementation(() => {
      idx += 1;
      return Promise.resolve({
        user,
        token: {
          id: `tok-${idx}`,
          scopes: ['portfolio:read'],
          lastUsedAt: null,
        },
      });
    });
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);

    for (let i = 0; i < API_TOKEN_IP_CEILING.limit; i += 1) {
      const generated = generateApiToken();
      const { context } = makeContext(
        DummyController.prototype.allowed,
        { authorization: `Bearer ${generated.plaintextToken}` },
        '10.0.0.77',
      );
      expect(await guard.canActivate(context)).toBe(true);
    }

    const overflowToken = generateApiToken();
    const overflowCtx = makeContext(
      DummyController.prototype.allowed,
      { authorization: `Bearer ${overflowToken.plaintextToken}` },
      '10.0.0.77',
    );
    await expect(guard.canActivate(overflowCtx.context)).rejects.toBeInstanceOf(
      ThrottlerException,
    );
    expect(
      Number(overflowCtx.replyHeaders['Retry-After']),
    ).toBeGreaterThanOrEqual(1);
    expect(validateToken).toHaveBeenCalledTimes(API_TOKEN_IP_CEILING.limit);
  });

  it('enforces per-token rate limit BEFORE 403 checks on real in-memory storage (hit 121 -> 429)', async () => {
    const generated = generateApiToken();
    const user = { id: 'user-1', email: 'owner@example.com' } as User;
    const { service, validateToken } = makeMockApiTokensService();
    validateToken.mockResolvedValue({
      user,
      token: {
        id: 'tok-loop',
        scopes: ['portfolio:read'],
        lastUsedAt: null,
      },
    });
    const guard = new JwtOrApiTokenGuard(new Reflector(), service, storage);

    // Loop against a FORBIDDEN endpoint — still counted against per-token budget!
    for (let i = 0; i < API_TOKEN_RATE_LIMIT.limit; i += 1) {
      const { context } = makeContext(
        DummyController.prototype.blocked,
        { authorization: `Bearer ${generated.plaintextToken}` },
        '10.0.0.9',
      );
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }

    // Hit limit + 1 throws 429 ThrottlerException instead of 403.
    const overflowCtx = makeContext(
      DummyController.prototype.blocked,
      { authorization: `Bearer ${generated.plaintextToken}` },
      '10.0.0.9',
    );
    await expect(guard.canActivate(overflowCtx.context)).rejects.toBeInstanceOf(
      ThrottlerException,
    );
    expect(
      Number(overflowCtx.replyHeaders['Retry-After']),
    ).toBeGreaterThanOrEqual(1);
  });
});
