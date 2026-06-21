import { ApiProperty } from '@nestjs/swagger';

export class RoleResponseDto {
  @ApiProperty({ example: '7b1c…' })
  id: string;

  @ApiProperty({ example: 'vip' })
  name: string;

  @ApiProperty({ example: 'VIP', nullable: true })
  label: string | null;

  @ApiProperty({
    description: 'The stored ability map { entitlementKey: value }.',
    example: { 'ai.monthlyUsdCap': '5', 'features.premium': true },
  })
  entitlements: Record<string, unknown>;
}
