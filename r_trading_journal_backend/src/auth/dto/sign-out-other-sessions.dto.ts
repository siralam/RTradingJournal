import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { MAX_PASSWORD_LENGTH } from '../../common/validators/is-strong-password.validator';

/**
 * Body for POST /auth/sign-out-other-sessions. The current password re-prompt
 * is a deliberate sensitive-action gate: it prevents an attacker holding a
 * stolen JWT from locking out the real user and rotating to a strictly newer
 * token. Same pattern GitHub / Google use on equivalent endpoints.
 */
export class SignOutOtherSessionsDto {
  @ApiProperty({
    description:
      'The acting user’s current password — re-prompted for sensitive action.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PASSWORD_LENGTH)
  currentPassword: string;
}
