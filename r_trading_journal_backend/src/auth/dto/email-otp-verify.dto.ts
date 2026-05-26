import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class EmailOtpVerifyDto {
  @ApiProperty({
    description:
      'Email address the OTP was issued to. Trimmed and lowercased at ' +
      'the DTO boundary so this lookup matches the row inserted by ' +
      '/auth/email-status.',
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
      'The 6-digit OTP from the email. Strictly 6 ASCII digits — leading ' +
      'zeros are significant (e.g. "012345" is a valid code).',
    example: '123456',
  })
  // Trim before validating so a clipboard paste with stray whitespace
  // (common with "copy code" buttons that include trailing space) fails
  // with the right 401 "invalid code" error from the OTP screen, not a
  // confusing 400 from the DTO. The Transform runs before the validators
  // because the global ValidationPipe has `transform: true`.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  // Hard-shape gate at the DTO boundary so the service layer can rely on
  // the code being exactly 6 digits. Defends against /verify being used
  // as a bcrypt-oracle: an attacker can't submit megabyte payloads and
  // burn CPU on every request.
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code: string;
}

/**
 * Result of a successful OTP verification. Discriminated union so the
 * frontend branches deterministically:
 *
 *   - `signup` — no User row exists for this email. The frontend routes
 *     to the password-setup screen; `POST /auth/signup` later consumes
 *     `signupToken` to mint the account.
 *   - `login`  — a User row exists. The frontend routes to the
 *     password-entry screen; `POST /auth/login`'s new-device branch
 *     consumes `loginToken` as proof of email control so the user can
 *     sign in from an untrusted device.
 *
 * Tokens are short-lived (10 minutes — see `ONBOARDING_TOKEN_EXPIRES_IN`)
 * HS256 JWTs signed with `JWT_SECRET`. Consumers MUST validate `aud`
 * explicitly to prevent token-class confusion.
 *
 * 401 errors (wrong code, expired, locked) come back as
 * `UnauthorizedException` with body `{ code, attemptsLeft?, lockedUntil? }`
 * — documented on the controller's @ApiResponse.
 */
export class EmailOtpVerifyResponseDto {
  @ApiProperty({
    description: 'Which next screen the frontend should navigate to.',
    enum: ['signup', 'login'],
    example: 'login',
  })
  kind: 'signup' | 'login';

  @ApiProperty({
    description:
      'Short-lived JWT proving email control for new-account creation. ' +
      'Returned only when `kind === "signup"`.',
    required: false,
    example: 'eyJhbGciOi...',
  })
  signupToken?: string;

  @ApiProperty({
    description:
      'Short-lived JWT proving email control for sign-in from an ' +
      'untrusted device. Returned only when `kind === "login"`.',
    required: false,
    example: 'eyJhbGciOi...',
  })
  loginToken?: string;
}
