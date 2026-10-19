import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import {
  ALLOWED_SPECIAL_CHARS,
  IsStrongPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../../common/validators/is-strong-password.validator';

/**
 * Onboarding signup body. Consumes the `signupToken` minted by
 * `/auth/email-otp/verify` when the verified email matched no User
 * row. The token's `aud` MUST be `onboarding:signup` and its `email`
 * claim MUST match the body's `email` — both checks live in
 * `AuthService.signup`. Without the token, /auth/signup refuses.
 *
 * No `name` field by design (Decision §5): display name defaults to
 * the email local-part and is editable later in Settings → Profile.
 */
export class SignupDto {
  @ApiProperty({
    description:
      'Email address — must equal the one carried by the signupToken. ' +
      'Trimmed and lowercased at the DTO boundary.',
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
    description: `New account password. Must be ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters and contain at least one letter, one digit, and one special character (${ALLOWED_SPECIAL_CHARS}).`,
    example: 'Passw0rd!',
    minLength: MIN_PASSWORD_LENGTH,
    maxLength: MAX_PASSWORD_LENGTH,
  })
  @IsString()
  @IsNotEmpty()
  @IsStrongPassword()
  password: string;

  @ApiProperty({
    description:
      'Short-lived JWT (aud `onboarding:signup`) issued by ' +
      '`/auth/email-otp/verify`. Proves email control for new-account ' +
      'creation. 10-minute TTL; expired tokens get 401.',
    example: 'eyJhbGciOi...',
  })
  @IsString()
  @IsNotEmpty()
  signupToken: string;

  @ApiProperty({
    description:
      'IANA timezone captured from the browser at sign-up — the new account ' +
      'UserSettings.timezone is seeded from it (the ONE sanctioned browser-tz ' +
      'use; everywhere else uses the stored journal tz). Canonicalised ' +
      'server-side; invalid/absent falls back to UTC.',
    example: 'Asia/Hong_Kong',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;
}
