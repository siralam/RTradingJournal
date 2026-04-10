import { ApiProperty } from '@nestjs/swagger';

export class FXRateResponseDto {
  @ApiProperty({ example: 'TWD', description: 'Base currency code' })
  base: string;

  @ApiProperty({
    description:
      'Map of currency codes to rates. Each rate represents how many units of the base currency equal 1 unit of the foreign currency.',
    example: { USD: 32.05, JPY: 0.21, TWD: 1 },
  })
  rates: Record<string, number>;
}
