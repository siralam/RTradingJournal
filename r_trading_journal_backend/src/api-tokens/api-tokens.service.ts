import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ApiToken, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  API_TOKEN_DISPLAY_PREFIX_LEN,
  generateApiToken,
  hashApiToken,
  isValidApiTokenFormat,
  verifyApiTokenHash,
} from './api-token-crypto';
import {
  type ApiTokenScope,
  normalizeAndValidateScopes,
} from './api-token-scopes';

export const MAX_ACTIVE_API_TOKENS_PER_USER = 20;
export const MAX_API_TOKEN_NAME_LENGTH = 100;
/** Minimum characters required for `--prefix` revocation (`rtj_` + >= 4 hex chars). */
export const MIN_REVOKE_PREFIX_LENGTH = 8;
/** Minimum interval between DB writes to `ApiToken.lastUsedAt`. */
export const LAST_USED_DEBOUNCE_MS = 60_000;

/**
 * Projection invariant: never select `tokenHash` when returning token metadata
 * to callers (CLI or future Settings API).
 */
const API_TOKEN_SUMMARY_SELECT = {
  id: true,
  name: true,
  tokenPrefix: true,
  scopes: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

export interface CreateApiTokenInput {
  name: string;
  scopes: readonly string[];
  expiresAt?: Date | null;
}

export interface ApiTokenSummary {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface CreatedApiToken extends ApiTokenSummary {
  /** Shown once at creation and never stored or retrievable again. */
  plaintextToken: string;
}

export interface ValidatedApiToken {
  user: User;
  token: ApiToken;
}

/**
 * Manages personal API tokens (`ApiToken`).
 *
 * Service-layer contract is user-scoped (`userId` first, 404 on another user's
 * row) and transport-agnostic so both the production CLI today and a future
 * user-facing Settings controller share the exact same rules.
 */
@Injectable()
export class ApiTokensService {
  private readonly logger = new Logger(ApiTokensService.name);

  constructor(private readonly prisma: PrismaService) {}

  async createToken(
    userId: string,
    input: CreateApiTokenInput,
  ): Promise<CreatedApiToken> {
    const name = input.name.trim();
    if (name.length === 0 || name.length > MAX_API_TOKEN_NAME_LENGTH) {
      throw new BadRequestException(
        `Token name must be between 1 and ${MAX_API_TOKEN_NAME_LENGTH} characters`,
      );
    }

    const scopes: ApiTokenScope[] = normalizeAndValidateScopes(input.scopes);

    const now = new Date();
    const expiresAt = input.expiresAt ?? null;
    if (expiresAt !== null) {
      if (Number.isNaN(expiresAt.getTime())) {
        throw new BadRequestException('expiresAt must be a valid date');
      }
      if (expiresAt.getTime() <= now.getTime()) {
        throw new BadRequestException('expiresAt must be in the future');
      }
    }

    const generated = generateApiToken();

    const row = await this.prisma.$transaction(async (tx) => {
      const activeCount = await tx.apiToken.count({
        where: {
          userId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      });
      if (activeCount >= MAX_ACTIVE_API_TOKENS_PER_USER) {
        throw new BadRequestException(
          `Maximum of ${MAX_ACTIVE_API_TOKENS_PER_USER} active API tokens reached; revoke an existing token first`,
        );
      }

      return tx.apiToken.create({
        data: {
          userId,
          name,
          tokenPrefix: generated.tokenPrefix,
          tokenHash: generated.tokenHash,
          scopes,
          expiresAt,
        },
        select: API_TOKEN_SUMMARY_SELECT,
      });
    });

    return {
      ...row,
      plaintextToken: generated.plaintextToken,
    };
  }

  async listTokens(userId: string): Promise<ApiTokenSummary[]> {
    return this.prisma.apiToken.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: API_TOKEN_SUMMARY_SELECT,
    });
  }

  async revokeToken(userId: string, tokenId: string): Promise<ApiTokenSummary> {
    const existing = await this.prisma.apiToken.findFirst({
      where: { id: tokenId, userId },
      select: API_TOKEN_SUMMARY_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('API token not found');
    }
    if (existing.revokedAt !== null) {
      return existing;
    }

    // Constrain on `revokedAt: null` so a concurrent revocation (e.g. admin
    // emergency sign-out) cannot have its original audit timestamp overwritten.
    await this.prisma.apiToken.updateMany({
      where: { id: existing.id, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    const updated = await this.prisma.apiToken.findFirst({
      where: { id: existing.id, userId },
      select: API_TOKEN_SUMMARY_SELECT,
    });
    if (!updated) {
      throw new NotFoundException('API token not found');
    }
    return updated;
  }

  async revokeTokenByPrefix(
    userId: string,
    prefix: string,
  ): Promise<ApiTokenSummary> {
    const trimmed = prefix.trim();
    if (
      trimmed.length < MIN_REVOKE_PREFIX_LENGTH ||
      trimmed.length > API_TOKEN_DISPLAY_PREFIX_LEN
    ) {
      throw new BadRequestException(
        `Token prefix must be between ${MIN_REVOKE_PREFIX_LENGTH} and ${API_TOKEN_DISPLAY_PREFIX_LEN} characters (e.g. rtj_a1b2c3d4)`,
      );
    }

    const now = new Date();
    const matches = await this.prisma.apiToken.findMany({
      where: {
        userId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        tokenPrefix: { startsWith: trimmed },
      },
      select: { id: true },
    });
    if (matches.length === 0) {
      throw new NotFoundException('No active API token matches that prefix');
    }
    if (matches.length > 1) {
      throw new BadRequestException(
        'Multiple active API tokens match that prefix; revoke by --id instead',
      );
    }
    return this.revokeToken(userId, matches[0].id);
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const result = await this.prisma.apiToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  /**
   * Validates a raw `rtj_...` token in a single indexed query.
   * Returns `null` on any failure (bad format, not found, revoked, expired) so
   * the caller always emits a uniform `401 Unauthorized`.
   */
  async validateToken(rawToken: string): Promise<ValidatedApiToken | null> {
    if (!isValidApiTokenFormat(rawToken)) {
      return null;
    }

    const tokenHash = hashApiToken(rawToken);
    const row = await this.prisma.apiToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!row) {
      return null;
    }
    if (!verifyApiTokenHash(rawToken, row.tokenHash)) {
      return null;
    }
    if (row.revokedAt !== null) {
      return null;
    }
    const now = new Date();
    if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
      return null;
    }

    const { user, ...token } = row;
    return { user, token };
  }

  /**
   * Best-effort, debounced `lastUsedAt` stamp. Race-safe via the SQL predicate
   * so concurrent burst requests do not pile up redundant updates.
   */
  recordLastUsed(tokenId: string, previousLastUsedAt: Date | null): void {
    const now = new Date();
    if (
      previousLastUsedAt !== null &&
      now.getTime() - previousLastUsedAt.getTime() < LAST_USED_DEBOUNCE_MS
    ) {
      return;
    }

    const cutoff = new Date(now.getTime() - LAST_USED_DEBOUNCE_MS);
    void this.prisma.apiToken
      .updateMany({
        where: {
          id: tokenId,
          OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: cutoff } }],
        },
        data: { lastUsedAt: now },
      })
      .catch((err: unknown) => {
        this.logger.warn(
          `Failed to update lastUsedAt for API token ${tokenId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
  }
}
