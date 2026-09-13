import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { UsersService } from '../../users/users.service';
import { resolveJwtSecret } from '../jwt-secret';

export interface JwtPayload {
  sub: string;
  email: string;
  iat?: number; // issued-at, seconds since epoch (set by jsonwebtoken automatically)
  // When the SESSION started, seconds since epoch (the OIDC claim name).
  // Only set on tokens minted by /auth/refresh, which copy it from the token
  // they replace. A token without it started its session at `iat`.
  auth_time?: number;
  // Onboarding tokens (signup / login-step-up) are signed with the SAME
  // JWT_SECRET as session tokens but carry an `aud` claim. We reject any
  // token with an `aud` here so an onboarding token (which has a real
  // `sub`) cannot be substituted for a session token via Authorization
  // header. See onboarding-tokens.ts and ONBOARDING_REVAMP_PROGRESS.md.
  aud?: string;
}

/**
 * The moment the session behind this token started, in seconds.
 *
 * The revoke watermarks are compared against THIS, not against `iat`. A
 * refreshed token has a new `iat` but the same session start, so a refresh
 * that races with a revoke (validated just before the revoke is written,
 * signed just after) still yields a token the revoke rejects. Comparing
 * `iat` would let such a token slip past, and then be refreshed forever.
 */
export function sessionStartedAtSec(payload: JwtPayload): number | undefined {
  return payload.auth_time ?? payload.iat;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService.get<string>('JWT_SECRET')),
    });
  }

  async validate(payload: JwtPayload): Promise<User> {
    // Reject any token carrying an `aud` claim — session tokens never
    // set one, but every onboarding token (signupToken,
    // loginToken) does. Without this gate, an onboarding token would
    // pass validate() and elevate to a full session (it has a real
    // `sub`, fresh `iat`, etc.). Classic JWT token-class confusion
    // defence; keep the issuance side (auth.service.ts) and this
    // rejection side in sync if a new token class ever lands.
    if (payload.aud !== undefined) {
      throw new UnauthorizedException();
    }

    const user = await this.usersService.findById(payload.sub);
    if (!user) {
      throw new UnauthorizedException();
    }

    // Session-invalidation: reject any token issued before the latest of the
    // two session-revoking watermarks on the user:
    //   - passwordChangedAt — bumped by signup / change-password / reset-password
    //   - sessionsRevokedAt — bumped by "sign out other sessions"
    // `iat` is in seconds; the DB columns are millisecond DateTime — compare
    // in ms. Tolerate 1s of clock skew so a token issued in the same second
    // as a revoke still works (jsonwebtoken truncates iat to seconds, DateTime
    // is finer-grained). This is what lets the "sign out other sessions"
    // endpoint re-issue a JWT for the calling session in the same response.
    const startedAtSec = sessionStartedAtSec(payload);
    if (startedAtSec !== undefined) {
      const issuedAtMs = startedAtSec * 1000;
      const pwdChangedMs = user.passwordChangedAt.getTime();
      const sessionsRevokedMs = user.sessionsRevokedAt?.getTime() ?? 0;
      const thresholdMs = Math.max(pwdChangedMs, sessionsRevokedMs);
      if (issuedAtMs + 1000 < thresholdMs) {
        // Preserve diagnostic signal: tell support which watermark dominated
        // when the same user reports being unexpectedly logged out.
        const reason =
          sessionsRevokedMs > pwdChangedMs
            ? 'sessions revoked'
            : 'password change';
        throw new UnauthorizedException(`Session expired due to ${reason}`);
      }
    }

    return user;
  }
}
