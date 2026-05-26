import { Module } from '@nestjs/common';
import { EmailOtpService } from './email-otp.service';

/**
 * Module wrapper for the email-OTP subsystem. Provides `EmailOtpService`
 * so the auth orchestrator (Phase 5+) can inject it without taking a
 * direct dependency on PrismaService.
 *
 * No controllers — the HTTP surface for OTP (start/verify/resend) lands
 * in auth.controller alongside the rest of the auth endpoints; this
 * module owns only the service layer.
 */
@Module({
  providers: [EmailOtpService],
  exports: [EmailOtpService],
})
export class EmailOtpModule {}
