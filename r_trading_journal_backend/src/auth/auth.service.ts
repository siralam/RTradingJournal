import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import * as bcrypt from 'bcrypt';
import { AuthResponseDto } from './dto/auth-response.dto';
import { User } from '@prisma/client';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  async validateUser(email: string, password: string): Promise<User | null> {
    const user = await this.usersService.findByEmail(email);
    if (!user) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return null;
    }

    return user;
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
