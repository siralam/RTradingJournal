import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthCleanupService } from './auth-cleanup.service';
import { AuthController } from './auth.controller';
import { GoogleAuthService } from './google-auth.service';
import { PasswordResetService } from './password-reset.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { resolveJwtSecret } from './jwt-secret';
import { UsersModule } from '../users/users.module';
import { TrustedDeviceModule } from './trusted-device/trusted-device.module';
import { CaptchaModule } from './captcha/captcha.module';
import { EmailOtpModule } from './email-otp/email-otp.module';

@Module({
  imports: [
    UsersModule,
    PassportModule,
    TrustedDeviceModule,
    CaptchaModule,
    EmailOtpModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => {
        // 30d is the idle limit of the sliding session: the web app swaps
        // the token for a fresh one while the user is active (ADR-34 amendment).
        const expiresIn = configService.get<string>('JWT_EXPIRATION') ?? '30d';
        return {
          secret: resolveJwtSecret(configService.get<string>('JWT_SECRET')),
          signOptions: {
            expiresIn: expiresIn as `${number}${'s' | 'm' | 'h' | 'd'}`,
          },
        };
      },
      inject: [ConfigService],
    }),
  ],
  providers: [
    AuthService,
    AuthCleanupService,
    GoogleAuthService,
    PasswordResetService,
    JwtStrategy,
  ],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
