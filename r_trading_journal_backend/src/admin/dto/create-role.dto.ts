import { ApiProperty } from '@nestjs/swagger';
import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateRoleDto {
  @ApiProperty({
    description:
      'Stable machine name (lowercase letters/digits/_/-, starts with a letter).',
    example: 'vip',
  })
  @IsString()
  @Matches(/^[a-z][a-z0-9_-]{0,30}$/, {
    message:
      'name must be lowercase, start with a letter, and contain only letters, digits, "_" or "-"',
  })
  name: string;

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
      'Ability map { entitlementKey: value }. Validated against the code catalog ' +
      '(unknown keys / wrong-typed values are rejected). Decimal entitlements are ' +
      'decimal strings. Empty object = a no-op role.',
    example: { 'ai.monthlyUsdCap': '5', 'features.premium': true },
  })
  @IsObject()
  entitlements: Record<string, unknown>;
}
