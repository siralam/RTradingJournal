import { ApiProperty } from '@nestjs/swagger';
import { AdminUserRoleDto } from './admin-user-response.dto';

/**
 * The user's AI budget as the admin sees it. Exposing the cap + real spend
 * here is a deliberate ADR-44 amendment: the non-transparency choice ("cap and
 * spend stay server-internal") holds at the USER boundary; the admin boundary
 * is the bill-payer.
 */
export class AdminUserAiUsageDto {
  @ApiProperty({
    description: 'The UTC calendar month the figures cover.',
    example: '2026-07',
  })
  periodMonth: string;

  @ApiProperty({
    description:
      'Accrued AI spend this month, USD (decimal string). "0" is genuine: no ' +
      'ledger row means no spend.',
    type: String,
    example: '0.1234',
  })
  spentUsd: string;

  @ApiProperty({
    description:
      'The composed effective monthly cap, USD (decimal string). Always ' +
      'present (catalog floor applies when no role raises it).',
    type: String,
    example: '1',
  })
  capUsd: string;
}

/**
 * Admin per-user detail ("Account + usage" scope): identity + account state +
 * role grants + AI budget. Deliberately NO portfolio content, and never any
 * security material (password hash, token hashes, OTP codes).
 */
export class AdminUserDetailDto {
  @ApiProperty({ example: '7b1c…' })
  id: string;

  @ApiProperty({ example: 'friend@example.com' })
  email: string;

  @ApiProperty({ example: 'friend' })
  name: string;

  @ApiProperty({
    description: 'Signup instant (User.createdAt).',
    example: '2026-06-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    description:
      'Whether the user has a local password set (false = federated-only ' +
      'account so email+password login is blocked).',
  })
  hasPassword: boolean;

  @ApiProperty({
    description:
      'Linked federated identity providers (e.g. ["google"]). Empty when the ' +
      'account is password-only.',
    type: [String],
    example: ['google'],
  })
  identityProviders: string[];

  @ApiProperty({
    description:
      'Raw login-lockout instant. The account is locked while this is in the ' +
      'future; a past value is a stale fact (lock already expired). Null = ' +
      'never locked / cleared.',
    nullable: true,
    example: null,
  })
  lockedUntil: string | null;

  @ApiProperty({ type: [AdminUserRoleDto] })
  roles: AdminUserRoleDto[];

  @ApiProperty({
    description:
      'When the trial role auto-expires (trial grant + 14 days, computed ' +
      'server-side — the grant itself carries no expiresAt by design, ADR-44). ' +
      'Null when the user does not hold the trial role. May be in the past ' +
      'briefly before the daily expiry sweep removes the role.',
    nullable: true,
    example: '2026-07-15T12:00:00.000Z',
  })
  trialEndsAt: string | null;

  @ApiProperty({ type: AdminUserAiUsageDto })
  aiUsage: AdminUserAiUsageDto;
}
