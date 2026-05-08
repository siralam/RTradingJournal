import { ApiProperty } from '@nestjs/swagger';

/**
 * Closed position — lean shape returned by `GET /positions/closed`.
 *
 * Drops fields that don't apply to closed positions: currentPrice,
 * marketValue / marketValueInBase, unrealisedPnl, percentOfNav,
 * positionSizeInR, riskInR, averageEntryPrice (always 0 for closed rows
 * — the accumulator zeroes it on close). Reads come straight from the
 * denormalized Position columns; no Redis, no FX, no calc layer.
 *
 * All numeric values are decimal strings with at most 20 decimal places.
 */
export class ClosedPositionResponseDto {
  @ApiProperty({
    description: 'Position unique identifier',
    example: 'cl1abcd2e0000xyzpos1',
  })
  id: string;

  @ApiProperty({
    description: 'Portfolio ID this position belongs to',
    example: 'cl1abcd2e0000xyzport',
  })
  portfolioId: string;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
  })
  ticker: string;

  @ApiProperty({ description: 'Type of asset', example: 'STOCK' })
  assetType: string;

  @ApiProperty({ description: 'Exchange display name', example: 'NASDAQ' })
  exchange: string;

  @ApiProperty({
    description: 'Currency the position is denominated in',
    example: 'USD',
  })
  currency: string;

  @ApiProperty({
    description: 'Position entry date (ISO 8601)',
    example: '2024-01-15T10:30:00.000Z',
  })
  entryDate: string;

  @ApiProperty({
    description:
      'Position exit date if the user explicitly set one (ISO 8601). Distinct from `lastTransactionDate` — exitDate is a user-curated field, not derived from transactions.',
    example: '2024-08-10T15:45:00.000Z',
    nullable: true,
  })
  exitDate: string | null;

  @ApiProperty({
    description: 'Most recent transaction date for this position (ISO 8601).',
    example: '2024-08-10T15:45:00.000Z',
    nullable: true,
  })
  lastTransactionDate: string | null;

  @ApiProperty({
    description: 'Realised P&L in the position currency.',
    type: String,
    example: '372.55',
  })
  realisedPnl: string;

  @ApiProperty({
    description: 'Array of tag names',
    type: [String],
    example: ['tech', 'closed'],
  })
  tags: string[];

  @ApiProperty({
    description: 'Additional notes or remarks',
    example: 'Closed after earnings',
    nullable: true,
  })
  remarks: string | null;

  @ApiProperty({
    description: 'Position creation timestamp (ISO 8601)',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt: string;
}
