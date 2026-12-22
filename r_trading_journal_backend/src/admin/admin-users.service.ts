import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AiUsageService } from '../entitlements/ai-usage.service';
import { serializeDecimal } from '../common/decimal';
import { TRIAL_DURATION_MS, TRIAL_ROLE_NAME } from './role-defs';
import { AdminUsersQueryDto } from './dto/admin-users-query.dto';
import {
  AdminUserListItemDto,
  PaginatedAdminUsersDto,
} from './dto/admin-user-list.dto';
import { AdminUserDetailDto } from './dto/admin-user-detail.dto';
import { AdminUserRoleDto } from './dto/admin-user-response.dto';

/** A UserRole row as selected for the role DTO mapping. */
type UserRoleRow = {
  roleId: string;
  createdAt: Date;
  expiresAt: Date | null;
  role: { name: string; label: string | null };
};

const USER_ROLES_SELECT = {
  select: {
    roleId: true,
    createdAt: true,
    expiresAt: true,
    role: { select: { name: true, label: true } },
  },
  orderBy: { createdAt: 'asc' },
} satisfies Prisma.User$rolesArgs;

/**
 * Admin user inspection (the read side of the admin panel — DECISIONS.md
 * ADR-44 amendment): the paginated user list and the per-user detail. Role
 * WRITES (assign/unassign) stay in RolesService.
 *
 * Scope is "account + usage" — identity, account state, role grants, AI
 * budget. NO portfolio content, and NEVER security material (the password
 * column is read only to derive the `hasPassword` boolean).
 */
@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly aiUsage: AiUsageService,
  ) {}

  async listUsers(query: AdminUsersQueryDto): Promise<PaginatedAdminUsersDto> {
    const where: Prisma.UserWhereInput = query.search
      ? {
          OR: [
            { email: { contains: query.search, mode: 'insensitive' } },
            { name: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [totalItems, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          email: true,
          name: true,
          createdAt: true,
          roles: USER_ROLES_SELECT,
        },
      }),
    ]);
    const data: AdminUserListItemDto[] = users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      createdAt: u.createdAt.toISOString(),
      roles: u.roles.map((r) => this.toRoleDto(r)),
    }));
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: Math.max(1, Math.ceil(totalItems / query.pageSize)),
      },
    };
  }

  async getUserDetail(userId: string): Promise<AdminUserDetailDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        createdAt: true,
        // Presence check only — mapped to `hasPassword` below, the hash never
        // leaves this method.
        password: true,
        lockedUntil: true,
        identities: { select: { provider: true } },
        roles: USER_ROLES_SELECT,
      },
    });
    if (!user) throw new NotFoundException('User not found');

    const [capUsd, spentUsd] = await Promise.all([
      this.entitlements.getAiMonthlyCapUsd(userId),
      this.aiUsage.getCurrentMonthSpendUsd(userId),
    ]);

    // Mirrors TrialExpiryService: trial end = grant createdAt + 14 days (the
    // grant deliberately carries no expiresAt — ADR-44 trial addendum). A past
    // value is shown as-is (the daily sweep just hasn't removed it yet).
    const trialGrant = user.roles.find((r) => r.role.name === TRIAL_ROLE_NAME);
    const trialEndsAt = trialGrant
      ? new Date(
          trialGrant.createdAt.getTime() + TRIAL_DURATION_MS,
        ).toISOString()
      : null;

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt.toISOString(),
      hasPassword: user.password !== null,
      identityProviders: user.identities.map((i) => i.provider),
      lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
      roles: user.roles.map((r) => this.toRoleDto(r)),
      trialEndsAt,
      aiUsage: {
        periodMonth: this.aiUsage.periodMonth(),
        spentUsd: spentUsd.toFixed(),
        // Composed (computed) Decimal → egress-boundary serializer.
        capUsd: serializeDecimal(capUsd),
      },
    };
  }

  // --- remediation actions ---------------------------------------------------

  /**
   * Clear a login lockout: reset `lockedUntil` + the failed-attempt counter so
   * the user gets a fresh 5-strike budget immediately (mirrors what a
   * successful login does — see the User model comments).
   */
  async unlockUser(userId: string): Promise<void> {
    try {
      await this.prisma.user.update({
        where: { id: userId },
        data: { lockedUntil: null, failedLoginAttempts: 0 },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2025'
      ) {
        throw new NotFoundException('User not found');
      }
      throw e;
    }
  }

  /**
   * Force-sign-out ALL of a user's sessions: bump the `sessionsRevokedAt`
   * watermark (JwtStrategy rejects every earlier-issued JWT) AND soft-revoke
   * every active trusted-device row — the same pair the user-facing
   * `/auth/sign-out-other-sessions` remediation performs (a surviving
   * TrustedDevice row would defeat the watermark; see ADR-34).
   *
   * The three writes (sessionsRevokedAt, active TrustedDevice rows, and active
   * ApiToken rows) are done directly on Prisma rather than through AuthService
   * / TrustedDeviceService / ApiTokensService because AdminModule must not
   * import AuthModule (documented one-way dependency — AuthModule imports
   * AdminModule for the signup-path role grants). Unlike the user-facing flow
   * there is NO fresh-JWT reissue: the target is not the caller. An admin
   * targeting THEMSELVES revokes their own session too (the UI warns).
   */
  async signOutAllSessions(userId: string): Promise<void> {
    const now = new Date();
    try {
      await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id: userId },
          data: { sessionsRevokedAt: now },
        }),
        this.prisma.trustedDevice.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        }),
        this.prisma.apiToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        }),
      ]);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2025'
      ) {
        throw new NotFoundException('User not found');
      }
      throw e;
    }
  }

  /**
   * Zero the user's CURRENT-month AI spend by deleting the ledger row — the
   * same reset `TrialExpiryService` performs at trial end (an in-flight AI
   * call around the reset can leave a few cents of residual spend; benign,
   * same accepted class as ADR-44's soft-cap overshoot).
   */
  async resetAiUsage(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');
    await this.prisma.aiUsageLedger.deleteMany({
      where: { userId, periodMonth: this.aiUsage.periodMonth() },
    });
  }

  private toRoleDto(r: UserRoleRow): AdminUserRoleDto {
    return {
      roleId: r.roleId,
      name: r.role.name,
      label: r.role.label,
      grantedAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    };
  }
}
