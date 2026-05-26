import { IsEmail, IsNotEmpty, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class ForgotPasswordDto {
  @ApiProperty({
    description: 'Email address to send the reset link to',
    example: 'user@example.com',
  })
  // Match the normalisation done by every other onboarding DTO so the
  // reset lookup hits the same row the onboarding flow would. Without
  // this, mixed-case users typing "Foo@Bar.com" would silently get a
  // 204 with no email sent (the constant-time response masks the
  // underlying findUnique miss). See the cross-phase review #4 finding.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;
}
