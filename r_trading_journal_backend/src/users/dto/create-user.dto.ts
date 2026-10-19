import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  ALLOWED_SPECIAL_CHARS,
  IsStrongPassword,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../../common/validators/is-strong-password.validator';

/**
 * Service-layer input for `UsersService.create`. Used by the onboarding
 * `/auth/signup` (no name supplied — defaults to the email local-part). The
 * optional `name` lets a future internal caller seed it explicitly.
 *
 * No `@Post('/users/signup')` controller — that legacy endpoint was
 * deleted in Phase 8 of the onboarding revamp. New accounts must come
 * through `/auth/signup`, which guarantees a verified email via the
 * signup token.
 */
export class CreateUserDto {
  @ApiProperty({
    description: 'User email address',
    example: 'user@example.com',
  })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    description: `User password. Must be ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters and contain at least one letter, one digit, and one special character (${ALLOWED_SPECIAL_CHARS}).`,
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
      'User display name. Optional — when omitted the User row is ' +
      'seeded with the email local-part (everything before the "@"). ' +
      'Onboarding /auth/signup deliberately omits this; Settings → ' +
      'Profile is where the user picks a real name later.',
    example: 'John Doe',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiProperty({
    description:
      'IANA timezone to seed UserSettings.timezone with (browser tz captured ' +
      'at sign-up). Canonicalised in the service; null/invalid → UTC default.',
    example: 'Asia/Hong_Kong',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;
}
