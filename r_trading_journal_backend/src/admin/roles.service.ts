import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ENTITLEMENT_CATALOG,
  validateEntitlements,
} from '../entitlements/entitlements.catalog';
import { ADMIN_ROLE_NAME, SEED_ROLES, TRIAL_ROLE_NAME } from './role-defs';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { AssignRoleDto } from './dto/assign-role.dto';
import { RoleResponseDto } from './dto/role-response.dto';
import { AdminUserResponseDto } from './dto/admin-user-response.dto';
import { EntitlementCatalogEntryDto } from './dto/entitlement-catalog.dto';

/** A role row as selected for the response DTO. */
type RoleRow = {
  id: string;
  name: string;
  label: string | null;
  entitlements: Prisma.JsonValue;
};

/** A user row with its role assignments, as selected for the admin lookup. */
type UserWithRolesRow = {
  id: string;
  email: string;
  name: string;
  roles: {
    roleId: string;
    createdAt: Date;
    expiresAt: Date | null;
    role: { name: string; label: string | null };
  }[];
};

/**
 * All role operations (DECISIONS.md ADR-44): the boot seed + ADMIN_EMAILS
 * promotion, the signup-path role grants (composed into the caller's
 * transaction), and the admin-API role CRUD + assignment. Exported so
 * UsersService / GoogleAuthService can call `grantSignupRoles`.
 */
@Injectable()
export class RolesService {
  private readonly logger = new Logger(RolesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  // --- bootstrap + owner promotion -----------------------------------------

  /** Owner emails from ADMIN_EMAILS (comma-separated), trimmed + lowercased. */
  getAdminEmails(): string[] {
    const raw = this.config.get<string>('ADMIN_EMAILS') ?? '';
    return raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0);
  }

  /**
   * Create the base roles if they do not exist. Idempotent and NON-destructive:
   * an existing role is left untouched (`update: {}`), so an admin's runtime
   * entitlement edits survive a redeploy.
   */
  async ensureBaseRolesSeeded(): Promise<void> {
    for (const r of SEED_ROLES) {
      // Seeds go through the SAME catalog validation as an admin write, so a
      // fat-fingered key / wrong-typed value fails LOUDLY at boot instead of
      // silently persisting a role that falls through to the floor (which, for
      // the admin role, would lock everyone out). A SEED_ROLES regression is
      // also caught at CI by role-defs.spec.ts.
      const entitlements = validateEntitlements(r.entitlements);
      await this.prisma.role.upsert({
        where: { name: r.name },
        create: {
          name: r.name,
          label: r.label,
          entitlements: entitlements as Prisma.InputJsonValue,
        },
        update: {},
      });
    }
  }

  /**
   * Ensure every existing user whose email is in ADMIN_EMAILS holds the admin
   * role. Run at boot; users created AFTER boot are covered by the signup-path
   * `grantAdminIfOwnerEmail` hook instead.
   */
  async promoteAdminEmails(): Promise<void> {
    const emails = this.getAdminEmails();
    if (emails.length === 0) return;
    for (const email of emails) {
      const user = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true, email: true },
      });
      if (!user) {
        this.logger.log(
          `ADMIN_EMAILS: no user yet for ${email} (will promote on signup)`,
        );
        continue;
      }
      const granted = await this.prisma.$transaction((tx) =>
        this.grantRoleByName(tx, user.id, ADMIN_ROLE_NAME),
      );
      if (granted) {
        this.logger.log(`Ensured admin role for ${user.email}`);
      } else {
        this.logger.error(
          `Could not grant admin to ${user.email} — the "${ADMIN_ROLE_NAME}" role is missing (seeding may have failed).`,
        );
      }
    }
  }

  /**
   * Assign a role (by name) to a user, create-if-missing. Operates on the
   * caller's transaction client so it composes into a signup `$transaction`.
   * A missing role name is logged and skipped (never throws into a signup).
   * Returns whether the grant landed, so callers can surface a louder signal
   * when an EXPECTED role (e.g. admin) is unexpectedly absent.
   */
  async grantRoleByName(
    tx: Prisma.TransactionClient,
    userId: string,
    roleName: string,
    assignedBy?: string,
  ): Promise<boolean> {
    const role = await tx.role.findUnique({
      where: { name: roleName },
      select: { id: true },
    });
    if (!role) {
      this.logger.warn(
        `Role "${roleName}" not found — cannot grant to user ${userId}`,
      );
      return false;
    }
    await tx.userRole.upsert({
      where: { userId_roleId: { userId, roleId: role.id } },
      create: { userId, roleId: role.id, assignedBy: assignedBy ?? null },
      // Already assigned → leave the existing expiresAt / assignedBy untouched.
      update: {},
    });
    return true;
  }

  /** Grant admin to a freshly-created user iff their email is an owner email. */
  async grantAdminIfOwnerEmail(
    tx: Prisma.TransactionClient,
    userId: string,
    email: string,
  ): Promise<void> {
    if (!this.getAdminEmails().includes(email.toLowerCase())) return;
    const granted = await this.grantRoleByName(tx, userId, ADMIN_ROLE_NAME);
    if (granted) {
      this.logger.log(`Granted admin role to owner email ${email}`);
    } else {
      // Owner can't be made admin because the admin role is missing — a real
      // misconfiguration (boot seed likely failed). Loud so it isn't silent.
      this.logger.error(
        `Owner email ${email} could NOT be granted admin — the "${ADMIN_ROLE_NAME}" role is missing.`,
      );
    }
  }

  /**
   * Grant the default roles a freshly-created user gets: the `trial` role
   * (everyone — a $1/14-day AI cap, auto-expired by TrialExpiryService) plus
   * `admin` iff the email is an owner email. Called from BOTH signup paths
   * (email + Google) inside their creation transaction so they stay in sync
   * (ADR-44 trial addendum). The trial grant carries no `expiresAt` on purpose.
   */
  async grantSignupRoles(
    tx: Prisma.TransactionClient,
    userId: string,
    email: string,
  ): Promise<void> {
    const trialGranted = await this.grantRoleByName(
      tx,
      userId,
      TRIAL_ROLE_NAME,
    );
    if (!trialGranted) {
      // trial is granted to EVERY new user, so a missing role is a real seeding
      // regression (every signup would silently get only the $0.20 floor) —
      // surface it loudly. Never throws: a signup must not fail over this.
      this.logger.error(
        `Could not grant the "${TRIAL_ROLE_NAME}" role on signup for user ${userId} — the role is missing (seeding may have failed).`,
      );
    }
    await this.grantAdminIfOwnerEmail(tx, userId, email);
  }

  // --- admin API: role CRUD ------------------------------------------------

  /**
   * Read-only projection of the code catalog for the panel's role editor.
   * Explicit field-by-field mapping (not a spread) so a future field added to
   * `EntitlementDef` never leaks to the wire without a deliberate choice here.
   */
  getEntitlementCatalog(): EntitlementCatalogEntryDto[] {
    return ENTITLEMENT_CATALOG.map((d) => ({
      key: d.key,
      type: d.type,
      compose: d.compose,
      default: d.default,
    }));
  }

  async listRoles(): Promise<RoleResponseDto[]> {
    const roles = await this.prisma.role.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, label: true, entitlements: true },
    });
    return roles.map((r) => this.toRoleResponse(r));
  }

  async createRole(dto: CreateRoleDto): Promise<RoleResponseDto> {
    const entitlements = validateEntitlements(dto.entitlements);
    try {
      const role = await this.prisma.role.create({
        data: {
          name: dto.name,
          label: dto.label ?? null,
          entitlements: entitlements as Prisma.InputJsonValue,
        },
        select: { id: true, name: true, label: true, entitlements: true },
      });
      return this.toRoleResponse(role);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException(
          `A role named "${dto.name}" already exists`,
        );
      }
      throw e;
    }
  }

  /** PUT-replace: the role's name is immutable; label + entitlements are replaced. */
  async updateRole(id: string, dto: UpdateRoleDto): Promise<RoleResponseDto> {
    const entitlements = validateEntitlements(dto.entitlements);
    try {
      const role = await this.prisma.role.update({
        where: { id },
        data: {
          label: dto.label ?? null,
          entitlements: entitlements as Prisma.InputJsonValue,
        },
        select: { id: true, name: true, label: true, entitlements: true },
      });
      return this.toRoleResponse(role);
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2025'
      ) {
        throw new NotFoundException('Role not found');
      }
      throw e;
    }
  }

  async deleteRole(id: string): Promise<void> {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { name: true },
    });
    if (!role) throw new NotFoundException('Role not found');
    if (role.name === ADMIN_ROLE_NAME) {
      // Guard against locking everyone out of the admin surface.
      throw new BadRequestException('The admin role cannot be deleted');
    }
    // Cascade clears the UserRole assignments (schema onDelete: Cascade).
    await this.prisma.role.delete({ where: { id } });
  }

  // --- admin API: role assignment -------------------------------------------
  // (User inspection — the paginated list + detail — lives in AdminUsersService.)

  async assignRole(
    userId: string,
    dto: AssignRoleDto,
    assignedBy: string,
  ): Promise<AdminUserResponseDto> {
    const [user, role] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }),
      this.prisma.role.findUnique({
        where: { id: dto.roleId },
        select: { id: true },
      }),
    ]);
    if (!user) throw new NotFoundException('User not found');
    if (!role) throw new NotFoundException('Role not found');

    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    // Reject a past expiry: the resolver ignores expired rows, so this would
    // store a dead-on-arrival assignment that confusingly shows up as a
    // held-but-expired role. To revoke, use unassign instead.
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('expiresAt must be in the future');
    }
    await this.prisma.userRole.upsert({
      where: { userId_roleId: { userId, roleId: dto.roleId } },
      create: { userId, roleId: dto.roleId, assignedBy, expiresAt },
      update: { assignedBy, expiresAt },
    });
    return this.findUserWithRolesById(userId);
  }

  async unassignRole(userId: string, roleId: string): Promise<void> {
    try {
      await this.prisma.userRole.delete({
        where: { userId_roleId: { userId, roleId } },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2025'
      ) {
        throw new NotFoundException('Role assignment not found');
      }
      throw e;
    }
  }

  // --- mappers -------------------------------------------------------------

  private async findUserWithRolesById(
    userId: string,
  ): Promise<AdminUserResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: this.userWithRolesSelect(),
    });
    if (!user) throw new NotFoundException('User not found');
    return this.toUserResponse(user);
  }

  private userWithRolesSelect() {
    return {
      id: true,
      email: true,
      name: true,
      roles: {
        select: {
          roleId: true,
          createdAt: true,
          expiresAt: true,
          role: { select: { name: true, label: true } },
        },
      },
    } satisfies Prisma.UserSelect;
  }

  private toRoleResponse(role: RoleRow): RoleResponseDto {
    return {
      id: role.id,
      name: role.name,
      label: role.label,
      entitlements: (role.entitlements ?? {}) as Record<string, unknown>,
    };
  }

  private toUserResponse(user: UserWithRolesRow): AdminUserResponseDto {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      roles: user.roles.map((r) => ({
        roleId: r.roleId,
        name: r.role.name,
        label: r.role.label,
        grantedAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
      })),
    };
  }
}
