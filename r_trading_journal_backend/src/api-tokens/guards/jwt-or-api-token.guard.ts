import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerException } from '@nestjs/throttler';
import type { User } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ExtractJwt } from 'passport-jwt';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ResilientThrottlerStorage } from '../../redis/resilient-throttler-storage';
import {
  isApiTokenCandidate,
  isValidApiTokenFormat,
} from '../api-token-crypto';
import { type ApiTokenScope, isApiTokenScope } from '../api-token-scopes';
import { ApiTokensService } from '../api-tokens.service';
import { ALLOW_API_TOKEN_KEY } from '../decorators/allow-api-token.decorator';

/**
 * Per-IP ceiling on ALL `rtj_*` bearer attempts BEFORE any DB lookup, capping
 * Postgres pool pressure from unauthenticated traffic.
 *
 * `blockDurationMs` MUST be non-zero (equal to `ttlMs`): `@nestjs/throttler`'s
 * in-memory fallback immediately resets `isBlocked` when `blockDuration === 0`.
 */
export const API_TOKEN_IP_CEILING = {
  ttlMs: 60_000,
  limit: 240,
  blockDurationMs: 60_000,
  throttlerName: 'api-token-ip',
} as const;

/** Per-IP cap on failed (invalid, malformed, revoked, expired) `rtj_*` attempts. */
export const API_TOKEN_INVALID_IP_LIMIT = {
  ttlMs: 60_000,
  limit: 30,
  blockDurationMs: 60_000,
  throttlerName: 'api-token-invalid',
} as const;

/** Per-token cap applied immediately after validation (before 403 checks). */
export const API_TOKEN_RATE_LIMIT = {
  ttlMs: 60_000,
  limit: 120,
  blockDurationMs: 60_000,
  throttlerName: 'api-token',
} as const;

const MAX_BLOCKED_IP_ENTRIES = 10_000;

type ApiTokenAwareRequest = FastifyRequest & {
  user?: User;
  authMethod?: 'jwt' | 'api-token';
  apiTokenId?: string;
};

/**
 * Dual auth guard for routes that opt into personal API tokens alongside
 * standard browser JWT sessions.
 *
 * - Non-`rtj_` Bearer tokens (and missing headers) delegate straight to
 *   `JwtAuthGuard` with zero behaviour change for web users.
 * - `rtj_` Bearer tokens validate against `ApiTokensService` and **fail
 *   closed** unless the specific handler method carries `@AllowApiToken(scope)`
 *   and the token holds that scope.
 */
@Injectable()
export class JwtOrApiTokenGuard extends JwtAuthGuard {
  /**
   * Fast pre-DB block map populated when an IP trips `API_TOKEN_INVALID_IP_LIMIT`.
   * Stops further Postgres lookups from that IP until the block window expires
   * (even for validly-formatted probe tokens).
   */
  private readonly blockedInvalidIps = new Map<string, number>();

  constructor(
    private readonly reflector: Reflector,
    private readonly apiTokensService: ApiTokensService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<ApiTokenAwareRequest>();
    const reply = http.getResponse<FastifyReply | undefined>();
    const bearer = ExtractJwt.fromAuthHeaderAsBearerToken()(req);

    if (!bearer || !isApiTokenCandidate(bearer)) {
      const allowed = Boolean(await super.canActivate(context));
      if (allowed) {
        req.authMethod = 'jwt';
      }
      return allowed;
    }

    const clientIp = req.ip ?? 'unknown';

    // 1. Pre-DB fast reject if this IP recently tripped the invalid-token cap.
    const blockedUntil = this.blockedInvalidIps.get(clientIp);
    if (blockedUntil !== undefined) {
      const remainingMs = blockedUntil - Date.now();
      if (remainingMs > 0) {
        this.setRetryAfter(reply, Math.ceil(remainingMs / 1000));
        throw new ThrottlerException();
      }
      this.blockedInvalidIps.delete(clientIp);
    }

    // 2. Pre-DB per-IP ceiling so unauthenticated traffic cannot exhaust the
    //    Postgres connection pool.
    await this.enforceLimit(
      reply,
      `api-token-ip:${clientIp}`,
      API_TOKEN_IP_CEILING.ttlMs,
      API_TOKEN_IP_CEILING.limit,
      API_TOKEN_IP_CEILING.blockDurationMs,
      API_TOKEN_IP_CEILING.throttlerName,
    );

    // 3. Strict format gate before touching Postgres.
    if (!isValidApiTokenFormat(bearer)) {
      await this.recordInvalidAttempt(reply, clientIp);
      throw new UnauthorizedException();
    }

    // 4. Single-query DB lookup + revocation / expiry check.
    const validated = await this.apiTokensService.validateToken(bearer);
    if (!validated) {
      await this.recordInvalidAttempt(reply, clientIp);
      throw new UnauthorizedException();
    }

    // 5. Per-token rate limit BEFORE route/scope 403 checks so a runaway loop
    //    hitting a forbidden route is still throttled.
    await this.enforceLimit(
      reply,
      `api-token:${validated.token.id}`,
      API_TOKEN_RATE_LIMIT.ttlMs,
      API_TOKEN_RATE_LIMIT.limit,
      API_TOKEN_RATE_LIMIT.blockDurationMs,
      API_TOKEN_RATE_LIMIT.throttlerName,
    );

    // 6. Handler-level-ONLY opt-in check (fail closed).
    const requiredScope = this.reflector.get<ApiTokenScope | undefined>(
      ALLOW_API_TOKEN_KEY,
      context.getHandler(),
    );
    if (!requiredScope || !isApiTokenScope(requiredScope)) {
      throw new ForbiddenException(
        'API tokens are not allowed on this endpoint',
      );
    }

    // 7. Scope check (validates against the code-side catalog).
    const hasScope = validated.token.scopes.some(
      (s) => isApiTokenScope(s) && s === requiredScope,
    );
    if (!hasScope) {
      throw new ForbiddenException('Insufficient API token scope');
    }

    req.user = validated.user;
    req.authMethod = 'api-token';
    req.apiTokenId = validated.token.id;

    this.apiTokensService.recordLastUsed(
      validated.token.id,
      validated.token.lastUsedAt,
    );

    return true;
  }

  private async recordInvalidAttempt(
    reply: FastifyReply | undefined,
    clientIp: string,
  ): Promise<void> {
    const record = await this.throttlerStorage.increment(
      `api-token-invalid:${clientIp}`,
      API_TOKEN_INVALID_IP_LIMIT.ttlMs,
      API_TOKEN_INVALID_IP_LIMIT.limit,
      API_TOKEN_INVALID_IP_LIMIT.blockDurationMs,
      API_TOKEN_INVALID_IP_LIMIT.throttlerName,
    );
    if (
      record.isBlocked ||
      record.totalHits > API_TOKEN_INVALID_IP_LIMIT.limit
    ) {
      const retrySec = Math.max(
        1,
        Math.ceil(
          record.timeToBlockExpire > 0
            ? record.timeToBlockExpire
            : API_TOKEN_INVALID_IP_LIMIT.blockDurationMs / 1000,
        ),
      );
      this.rememberBlockedIp(clientIp, Date.now() + retrySec * 1000);
      this.setRetryAfter(reply, retrySec);
      throw new ThrottlerException();
    }
  }

  private async enforceLimit(
    reply: FastifyReply | undefined,
    key: string,
    ttlMs: number,
    limit: number,
    blockDurationMs: number,
    throttlerName: string,
  ): Promise<void> {
    const record = await this.throttlerStorage.increment(
      key,
      ttlMs,
      limit,
      blockDurationMs,
      throttlerName,
    );
    if (record.isBlocked || record.totalHits > limit) {
      const retrySec = Math.max(
        1,
        Math.ceil(
          record.timeToBlockExpire > 0
            ? record.timeToBlockExpire
            : blockDurationMs / 1000,
        ),
      );
      this.setRetryAfter(reply, retrySec);
      throw new ThrottlerException();
    }
  }

  private rememberBlockedIp(clientIp: string, untilMs: number): void {
    if (this.blockedInvalidIps.size >= MAX_BLOCKED_IP_ENTRIES) {
      const now = Date.now();
      for (const [ip, exp] of this.blockedInvalidIps) {
        if (exp <= now) {
          this.blockedInvalidIps.delete(ip);
        }
      }
      if (this.blockedInvalidIps.size >= MAX_BLOCKED_IP_ENTRIES) {
        this.blockedInvalidIps.clear();
      }
    }
    this.blockedInvalidIps.set(clientIp, untilMs);
  }

  private setRetryAfter(
    reply: FastifyReply | undefined,
    seconds: number,
  ): void {
    if (reply && typeof reply.header === 'function') {
      void reply.header('Retry-After', String(seconds));
    }
  }
}
