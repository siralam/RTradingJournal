import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { UsersService } from '../../users/users.service';

interface JwtPayload {
  sub: string;
  email: string;
  iat?: number; // issued-at, seconds since epoch (set by jsonwebtoken automatically)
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
      secretOrKey: configService.get<string>('JWT_SECRET') ?? 'default-secret',
    });
  }

  async validate(payload: JwtPayload): Promise<User> {
    const user = await this.usersService.findById(payload.sub);
    if (!user) {
      throw new UnauthorizedException();
    }

    // Session-invalidation-on-password-change: reject any token issued before
    // the user's most recent password change. `iat` is in seconds; the DB
    // column is millisecond DateTime — compare in ms. Tolerate 1s of clock
    // skew so a token issued in the same second as a password change still
    // works (jsonwebtoken truncates iat to seconds, DateTime is finer-grained).
    if (payload.iat !== undefined) {
      const issuedAtMs = payload.iat * 1000;
      const changedAtMs = user.passwordChangedAt.getTime();
      if (issuedAtMs + 1000 < changedAtMs) {
        throw new UnauthorizedException(
          'Session expired due to password change',
        );
      }
    }

    return user;
  }
}
