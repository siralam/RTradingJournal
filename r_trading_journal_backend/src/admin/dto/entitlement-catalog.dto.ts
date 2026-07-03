import { ApiProperty } from '@nestjs/swagger';

/**
 * One entry of the code-side entitlement catalog
 * (`src/entitlements/entitlements.catalog.ts`), exposed read-only so the admin
 * panel's role editor is generated from the catalog instead of hardcoding
 * entitlement keys (a new key in code shows up in the UI with no web change).
 */
export class EntitlementCatalogEntryDto {
  @ApiProperty({ example: 'ai.monthlyUsdCap' })
  key: string;

  @ApiProperty({ enum: ['decimal', 'boolean'], example: 'decimal' })
  type: string;

  @ApiProperty({
    description:
      'How the value composes across a user’s roles: "max" for decimal, ' +
      '"or" for boolean.',
    enum: ['max', 'or'],
    example: 'max',
  })
  compose: string;

  @ApiProperty({
    description:
      'The floor applied when no role raises the value. Decimal string for ' +
      'decimal keys, boolean for boolean keys.',
    oneOf: [{ type: 'string' }, { type: 'boolean' }],
    example: '0.20',
  })
  default: string | boolean;
}
