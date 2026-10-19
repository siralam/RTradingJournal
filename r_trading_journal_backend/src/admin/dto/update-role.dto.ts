import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * PUT-REPLACE semantics (DECISIONS.md ADR-44 / Phase-1 review #4): the admin
 * sends the FULL entitlements object for the role; it replaces what was stored.
 * This is deliberately NOT a merge — `validateEntitlements` accepts `{}` and
 * partial objects, so a merge could silently drop a key back to the floor
 * (the emptiness-vs-absence trap). The role's `name` is immutable (renaming
 * would break ADMIN_EMAILS promotion / the admin lookup).
 */
export class UpdateRoleDto {
  @ApiProperty({
    description: 'Human-readable label for the admin UI.',
    example: 'VIP',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;

  @ApiProperty({
    description:
      'The FULL ability map to store (replaces the existing one). Validated ' +
      'against the code catalog. Empty object clears all abilities (no-op role).',
    example: { 'ai.monthlyUsdCap': '5', 'features.premium': true },
  })
  @IsObject()
  entitlements: Record<string, unknown>;
}
