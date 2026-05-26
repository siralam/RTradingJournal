import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class EmailStatusDto {
  @ApiProperty({
    description:
      'Email address the user typed on the onboarding card. Trimmed and ' +
      'lowercased at the DTO boundary so mobile copy-paste (which often ' +
      'adds trailing whitespace) and mixed case both work.',
    example: 'user@example.com',
  })
  // Transform runs BEFORE validation when the global ValidationPipe has
  // `transform: true` (set in main.ts). Without this, IsEmail would reject
  // any leading/trailing whitespace with 400 before the service's own
  // .trim().toLowerCase() could normalise — a UX foot-gun on mobile.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsNotEmpty()
  // RFC 5321 hard cap on email length (64 local + 1 + 253 domain). Cheap
  // belt-and-braces against multi-KB strings that pass IsEmail's regex
  // because the regex doesn't enforce length limits.
  @MaxLength(254)
  email: string;

  @ApiProperty({
    description:
      'Cloudflare Turnstile token minted by the invisible widget on the ' +
      'frontend. Optional in dev (TURNSTILE_SECRET unset → server accepts ' +
      'any token); required in prod.',
    required: false,
    example: 'XXXX.YYYY.ZZZZ',
  })
  @IsOptional()
  @IsString()
  // Turnstile tokens are documented to be ≤ 2048 chars. Cap matches the
  // documented upper bound so an adversary can't pass arbitrarily large
  // payloads to our `URLSearchParams` body or to Cloudflare.
  @MaxLength(2048)
  captchaToken?: string;
}

/**
 * Routing decision returned by POST /auth/email-status. Deliberately a
 * binary discriminator with no User-existence signal:
 *
 *   - `password` — the device's trusted-device cookie is valid for this
 *     email AND the matched account has a local password; the frontend
 *     should route to the password-entry screen.
 *   - `otp`      — fall-back path. The frontend renders the OTP screen
 *     with the design's "we sent a 6-digit code to {email}" copy
 *     regardless of whether the email actually exists. If it does, the
 *     backend has already enqueued the OTP send fire-and-forget.
 *
 * The constant-time response and the identical UI copy are the actual
 * anti-enumeration defence; the field shape is intentionally minimal.
 */
export class EmailStatusResponseDto {
  @ApiProperty({
    description: 'Which onboarding screen the frontend should navigate to.',
    enum: ['password', 'otp'],
    example: 'otp',
  })
  path: 'password' | 'otp';
}
