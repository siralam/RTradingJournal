import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({
    description: 'User email address',
    example: 'user@example.com',
  })
  // Match the normalisation done by every other onboarding DTO so the
  // login email round-trips identically through the same lookup paths.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;

  @ApiProperty({
    description: 'User password',
    example: 'password123',
  })
  @IsString()
  @IsNotEmpty()
  password: string;

  @ApiProperty({
    description:
      'Short-lived loginToken from /auth/email-otp/verify (audience ' +
      '`onboarding:login-step-up`). Required when signing in from a ' +
      'device without a valid trusted-device cookie (the new-device ' +
      'flow). Omit when the browser carries the cookie — the cookie ' +
      'alone proves device trust.',
    required: false,
    example: 'eyJhbGciOi...',
  })
  @IsOptional()
  @IsString()
  loginToken?: string;
}
