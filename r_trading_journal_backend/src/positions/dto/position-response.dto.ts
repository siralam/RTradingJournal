import { ApiProperty } from '@nestjs/swagger';
import { AssetType } from '@prisma/client';

export class PositionResponseDto {
  @ApiProperty({
    description: 'Position unique identifier',
    example: '507f1f77bcf86cd799439011',
  })
  id: string;

  @ApiProperty({
    description: 'Portfolio ID this position belongs to',
    example: '507f1f77bcf86cd799439012',
  })
  portfolioId: string;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
  })
  ticker: string;

  @ApiProperty({
    description: 'Type of asset',
    example: AssetType.STOCK,
    enum: AssetType,
  })
  assetType: AssetType;

  @ApiProperty({
    description: 'Exchange where the asset is traded',
    example: 'NASDAQ',
  })
  exchange: string;

  @ApiProperty({
    description: 'Currency the asset is denominated in',
    example: 'USD',
  })
  currency: string;

  @ApiProperty({
    description: 'Position entry date and time',
    example: '2024-01-15T10:30:00.000Z',
  })
  entryDate: string;

  @ApiProperty({
    description: 'Position exit date and time (null if position is still open)',
    example: '2024-02-15T14:30:00.000Z',
    nullable: true,
  })
  exitDate: string | null;

  @ApiProperty({
    description: 'Initial stop loss price (decimal string)',
    type: String,
    example: '150.0',
    nullable: true,
  })
  initialStopLoss: string | null;

  @ApiProperty({
    description: 'Current stop loss price (decimal string)',
    type: String,
    example: '155.0',
    nullable: true,
  })
  currentStopLoss: string | null;

  @ApiProperty({
    description: 'Array of tag names',
    type: [String],
    example: ['tech', 'growth'],
  })
  tags: string[];

  @ApiProperty({
    description: 'Additional notes or remarks',
    example: 'Long-term tech position',
    nullable: true,
  })
  remarks: string | null;

  @ApiProperty({
    description: 'Internal crypto asset ID (CRYPTO only). Null for STOCK.',
    example: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
    nullable: true,
  })
  cryptoAssetId: string | null;

  @ApiProperty({
    description:
      'FK to the Exchange row (STOCK positions created via the symbol-search flow). Null for legacy or CRYPTO.',
    example: 'cl1abcd2e0000xyz',
    nullable: true,
  })
  exchangeId: string | null;

  @ApiProperty({
    description:
      'Canonical exchange-qualified symbol used by the price-refresh service. Falls back to ticker when null.',
    example: 'AAPL',
    nullable: true,
  })
  canonicalSymbol: string | null;

  @ApiProperty({
    description:
      'Free-text display name for CUSTOM positions (no asset master exists for them). Null for STOCK/CRYPTO and when the user set no name — never an empty string.',
    example: 'Vintage watch collection',
    nullable: true,
  })
  customName: string | null;

  @ApiProperty({
    description:
      'Latest user-set manual price (decimal string, CUSTOM only). Null for STOCK/CRYPTO and when never set — read paths then fall back to the last BUY/SELL transaction price.',
    type: String,
    example: '105.5',
    nullable: true,
  })
  manualPrice: string | null;

  @ApiProperty({
    description:
      'When the manual price was last updated (ISO 8601, CUSTOM only). Server-set; null when manualPrice is null.',
    example: '2026-07-02T10:30:00.000Z',
    nullable: true,
  })
  manualPriceUpdatedAt: string | null;

  @ApiProperty({
    description:
      'Optional comparison-benchmark ticker (one of the supported benchmarks). Null when not set.',
    example: 'SPY',
    nullable: true,
  })
  benchmark: string | null;

  @ApiProperty({
    description:
      'Optional user-set target allocation as a percent of NAV (decimal string, e.g. "12.34" = 12.34%). Null when not set.',
    type: String,
    example: '12.34',
    nullable: true,
  })
  targetNavPercent: string | null;

  @ApiProperty({
    description: 'Position creation timestamp',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt: string;
}
