import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { MAX_PASSWORD_LENGTH } from '../../common/validators/is-strong-password.validator';

/**
 * Body for POST /auth/sign-out-other-sessions. The sensitive-action gate
 * accepts EITHER:
 *
 *   - `currentPassword` — for users with a local password set (the
 *     typical case).
 *   - `idToken` — a fresh Google ID token, for federated-only users
 *     (no local password). The backend re-verifies the token against
 *     the user's linked Google identity.
 *
 * Sending both is allowed; the service picks the correct branch based
 * on whether the user's `User.password` is null. Sending neither is
 * a 400 / 401 from the service, depending on which branch the user
 * falls into.
 *
 * Same sensitive-action pattern as POST /auth/change-password — the
 * federated branch mirrors that endpoint's `idToken` gate.
 */
export class SignOutOtherSessionsDto {
  @ApiProperty({
    description:
      "The acting user's current password — re-prompted for sensitive action. " +
      'Required for users with a local password set; omit for federated-only ' +
      'users (and supply `idToken` instead).',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_PASSWORD_LENGTH)
  currentPassword?: string;

  @ApiProperty({
    description:
      'Fresh Google ID token for federated-only users. The backend re-verifies ' +
      'it against the user’s linked Google identity. Required when the user ' +
      'has no local password; ignored otherwise.',
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  idToken?: string;
}
