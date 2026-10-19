import { Module } from '@nestjs/common';
import { CaptchaService } from './captcha.service';

/**
 * Module wrapper for the Cloudflare Turnstile verifier. Provides
 * `CaptchaService` so later onboarding phases (email-status, otp/verify,
 * otp/resend) can inject it without each having to read config themselves.
 *
 * Global ConfigModule supplies `TURNSTILE_SECRET` — no extra imports needed.
 */
@Module({
  providers: [CaptchaService],
  exports: [CaptchaService],
})
export class CaptchaModule {}
