import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsStrongPassword,
  MAX_PASSWORD_LENGTH,
} from '../../common/validators/is-strong-password.validator';

export class ChangePasswordDto {
  @ApiProperty({
    description: 'Current password',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PASSWORD_LENGTH)
  currentPassword: string;

  @ApiProperty({
    description:
      'New password (8-128 chars, at least 1 letter, 1 digit, 1 special character)',
  })
  @IsString()
  @IsStrongPassword()
  newPassword: string;
}
