import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsStrongPassword } from '../../common/validators/is-strong-password.validator';

export class ResetPasswordDto {
  @ApiProperty({
    description: 'Single-use reset token issued by /auth/forgot-password',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  token: string;

  @ApiProperty({
    description:
      'New password (8-128 chars, at least 1 letter, 1 digit, 1 special character)',
  })
  @IsString()
  @IsStrongPassword()
  newPassword: string;
}
