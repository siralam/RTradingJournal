import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import * as bcrypt from 'bcrypt';
import { AuthResponseDto } from './dto/auth-response.dto';
import { ProfileResponseDto } from './dto/profile-response.dto';
import { PrismaService } from '../prisma/prisma.service';
import { User } from '@prisma/client';

/**
 * Outcome of an email+password login attempt.
 *
 *   - 'ok'         : credentials valid, return the user.
 *   - 'invalid'    : email not found OR password mismatch (collapsed into one
 *                    outcome so the controller cannot accidentally leak which
 *                    of the two it was).
 *   - 'use_google' : the account exists but has no local password — the user
 *                    must sign in via Google. This deliberately discloses
 *                    account existence; the trade-off is required by the UX
 *                    requirement that the frontend show a "use Google"
 *                    prompt. Same trade-off Google / GitHub make.
 */
export type LoginResult =
  | { kind: 'ok'; user: User }
  | { kind: 'invalid' }
  | { kind: 'use_google' };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private prisma: PrismaService,
  ) {}

  /**
   * Build the response for GET /auth/profile, including the list of linked
   * external identities and whether a local password is set.
   */
  async getProfile(user: User): Promise<ProfileResponseDto> {
    const identities = await this.prisma.userIdentity.findMany({
      where: { userId: user.id },
      select: { provider: true, email: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      hasPassword: user.password !== null,
      linkedProviders: identities.map((i) => ({
        provider: i.provider,
        email: i.email,
        linkedAt: i.createdAt,
      })),
    };
  }

  async validateUser(email: string, password: string): Promise<LoginResult> {
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      return { kind: 'invalid' };
    }
    if (user.password === null) {
      return { kind: 'use_google' };
    }
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return { kind: 'invalid' };
    }
    return { kind: 'ok', user };
  }

  login(user: User): AuthResponseDto {
    return this.buildAuthResponse(user, this.signToken(user));
  }

  /**
   * Bump the user's `sessionsRevokedAt` watermark — JwtStrategy will reject
   * every JWT issued before that moment on its next use — and immediately
   * issue a fresh JWT for the acting session so it stays signed in.
   *
   * Sensitive-action gate: requires the user's current password. Without it,
   * an attacker holding only a stolen JWT could lock out the real user AND
   * rotate to a strictly newer token. Same pattern GitHub / Google use.
   *
   * Clock-drift safety: `now` is sampled ONCE and used for both the DB write
   * and the JWT's `iat` claim. Without this, `jwtService.sign` would sample
   * `Date.now()` independently — and any backward wall-clock step between
   * the two reads (NTP correction, VM pause) could push the fresh token's
   * `iat` below the watermark, locking the caller out of their own session.
   */
  async signOutOtherSessions(
    userId: string,
    currentPassword: string,
    requesterIp?: string,
  ): Promise<AuthResponseDto> {
    const existing = await this.usersService.findById(userId);
    // Federated-only accounts (no local password) cannot use this endpoint —
    // the sensitive-action gate is impossible to satisfy. Surfaced as 400
    // (not 401): the caller IS authenticated, the action just requires a
    // prerequisite — and many clients auto-sign-out on 401.
    if (existing.password === null) {
      throw new BadRequestException(
        'Set a password before signing out other sessions',
      );
    }
    const ok = await bcrypt.compare(currentPassword, existing.password);
    if (!ok) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const now = new Date();
    const user = await this.usersService.revokeOtherSessions(userId, now);
    const iatSec = Math.floor(now.getTime() / 1000);
    const token = this.signToken(user, iatSec);

    this.logger.log(
      `Other sessions revoked for userId=${userId} from ip=${requesterIp ?? 'unknown'}`,
    );

    return this.buildAuthResponse(user, token);
  }

  /**
   * Sign a JWT for the given user. Pass `iatSec` to pin the issued-at claim
   * to a specific second — required by signOutOtherSessions so the new
   * token's iat is deterministically aligned with the watermark we just
   * wrote (independent of wall-clock drift). Omit it for normal login: the
   * jsonwebtoken library will set iat from current time.
   */
  private signToken(user: User, iatSec?: number): string {
    const payload: Record<string, unknown> = {
      email: user.email,
      sub: user.id,
    };
    if (iatSec !== undefined) payload.iat = iatSec;
    return this.jwtService.sign(payload);
  }

  private buildAuthResponse(user: User, accessToken: string): AuthResponseDto {
    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }
}
