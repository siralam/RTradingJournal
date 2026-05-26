import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

/**
 * POST /auth/email-otp/resend body.
 *
 * Mirrors `EmailStatusDto` (email + captchaToken) field-for-field because
 * the resend endpoint runs the same anti-enumeration gates:
 * CAPTCHA-then-lookup, fire-and-forget OTP send. We don't reuse the
 * EmailStatusDto class so the two endpoints can evolve independently —
 * and so Swagger groups the parameter documentation under the right
 * endpoint.
 *
 * **Keep in sync with `EmailStatusDto`**: if you tighten the email
 * validation (e.g. tighter `MaxLength`, blocklist, normalization
 * rules) or the captchaToken constraints over there, mirror the
 * change here. The intentional non-reuse is a Swagger-grouping
 * affordance, not a license to diverge.
 */
export class EmailOtpResendDto {
  @ApiProperty({
    description:
      'Email address that previously received an OTP. Trimmed and ' +
      'lowercased at the DTO boundary.',
    example: 'user@example.com',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;

  @ApiProperty({
    description:
      'Cloudflare Turnstile token minted by the invisible widget on the ' +
      'frontend (mint a fresh one for every resend submission). Optional ' +
      'in dev (TURNSTILE_SECRET unset → server accepts any token); ' +
      'required in prod.',
    required: false,
    example: 'XXXX.YYYY.ZZZZ',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  captchaToken?: string;
}
