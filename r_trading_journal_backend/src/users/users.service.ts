import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../admin/roles.service';
import { BCRYPT_COST } from '../auth/bcrypt.constants';
import { CreateUserDto } from './dto/create-user.dto';
import { normalizeIanaTimezone } from '../common/utils/timezone';
import {
  DEFAULT_PORTFOLIO_CURRENCY,
  DEFAULT_PORTFOLIO_NAME,
  DEFAULT_R_PERCENTAGE,
  SUPPORTED_CURRENCIES,
} from '../portfolio/constants';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private roles: RolesService,
  ) {}

  /**
   * Atomically seed a new account: User + UserSettings + default
   * Portfolio + zero Balance rows per supported currency. The eager
   * Balance rows let every later write hook update an existing row
   * instead of needing a get-or-create.
   *
   * Returns the raw Prisma `User` so callers that need to sign a JWT
   * (`AuthService.signup`) or build an auth response don't have to
   * re-look-up. Callers that need the public-DTO shape wrap with
   * `new UserResponseDto(...)` at the egress boundary.
   *
   * `name` defaults to the email local-part when omitted — Phase 8's
   * `/auth/signup` deliberately doesn't collect a name field.
   */
  async create(createUserDto: CreateUserDto): Promise<User> {
    // Normalize on write: `User.email` must always be stored lowercase (the
    // DB CHECK constraint enforces it), so a future caller that skips the
    // DTO-level @Transform can't store a mixed-case row that would be
    // unreachable by the lowercased login lookup.
    const email = createUserDto.email.trim().toLowerCase();

    // Check if user already exists
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(
      createUserDto.password,
      BCRYPT_COST,
    );

    // Default display name from email local-part. `'user@example.com' →
    // 'user'`. The email format is already validated by the caller's DTO
    // (or by us downstream) so the indexOf('@') is guaranteed to be ≥ 1.
    const name = createUserDto.name ?? email.slice(0, email.indexOf('@'));

    // Seed the journal timezone from the browser tz captured at sign-up (the
    // one sanctioned browser-tz use; ADR-31). Invalid / absent → null → the
    // schema's UTC default. Never fabricate a tz.
    const timezone = normalizeIanaTimezone(createUserDto.timezone);

    // Create user, default UserSettings, default Portfolio, and zero Balance
    // rows per supported currency atomically.
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
          name,
        },
      });

      await tx.userSettings.create({
        data: {
          userId: created.id,
          ...(timezone ? { timezone } : {}),
        },
      });

      await tx.portfolio.create({
        data: {
          userId: created.id,
          name: DEFAULT_PORTFOLIO_NAME,
          currency: DEFAULT_PORTFOLIO_CURRENCY,
          rPercentage: DEFAULT_R_PERCENTAGE,
          balances: {
            create: SUPPORTED_CURRENCIES.map((currency) => ({
              currency,
              amount: '0',
            })),
          },
        },
      });

      // Grant the signup default roles: `trial` (everyone — $1/14-day AI cap)
      // plus `admin` if this is an owner email (ADR-44). Composed into this
      // creation transaction.
      await this.roles.grantSignupRoles(tx, created.id, created.email);

      return created;
    });
  }

  async findByEmail(email: string) {
    // Defense-in-depth: `User.email` is stored lowercase (enforced by the DB
    // CHECK constraint), so trim+lowercase the lookup key here too — a caller
    // that bypasses the DTO-level @Transform must not silently miss the row.
    return this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });
  }

  async findById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  /**
   * Bump the user's `sessionsRevokedAt` watermark. `JwtStrategy.validate`
   * rejects any JWT issued before this timestamp, so every other live session
   * is invalidated on its next request. The caller is responsible for
   * re-issuing a fresh JWT to the acting session (see
   * `AuthService.signOutOtherSessions`).
   *
   * `at` is required (not defaulted to `new Date()`) so the caller can pin
   * the watermark to the same instant it uses for the new JWT's `iat` —
   * eliminates a wall-clock-drift race between the DB write and the sign().
   */
  async revokeOtherSessions(id: string, at: Date): Promise<User> {
    return this.prisma.user.update({
      where: { id },
      data: { sessionsRevokedAt: at },
    });
  }
}
