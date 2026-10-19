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

  @ApiProperty({
    description:
      'When these rates were observed (ISO 8601). `null` when unknown — e.g. a ' +
      'cache entry written before this field existed. Never fabricated.',
    example: '2026-08-27T15:04:05.000Z',
    nullable: true,
  })
  asOf: string | null;

  @ApiProperty({
    description:
      'True when the rates came from the last-known-good store because the live ' +
      'provider was unavailable. A raw fact about which path served the request, ' +
      'not a display flag — the client decides how (or whether) to surface it.',
    example: false,
  })
  stale: boolean;
}
