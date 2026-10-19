import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsStrongPassword,
  MAX_PASSWORD_LENGTH,
} from '../../common/validators/is-strong-password.validator';
import { MAX_GOOGLE_ID_TOKEN_LENGTH } from './google-login.dto';

export class ChangePasswordDto {
  @ApiProperty({
    description:
      'Current password. Required when the user already has a password set; ' +
      'omit (or send empty) when the user has no password yet — e.g. a Google ' +
      'sign-up setting their initial password.',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PASSWORD_LENGTH)
  currentPassword?: string;

  @ApiProperty({
    description:
      'New password (8-128 chars, at least 1 letter, 1 digit, 1 special character)',
  })
  @IsString()
  @IsStrongPassword()
  newPassword: string;

  @ApiProperty({
    description:
      'Fresh Google Identity Services ID token. REQUIRED when the user has ' +
      'no local password yet (i.e. signed up via Google and is setting an ' +
      'initial password). Acts as a sensitive-action step-up: the backend ' +
      're-verifies the token and confirms its `sub` matches the user’s ' +
      'linked Google identity. Ignored when the user already has a password ' +
      '(currentPassword is the step-up factor in that case).',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_GOOGLE_ID_TOKEN_LENGTH)
  idToken?: string;
}
