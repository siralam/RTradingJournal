import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsArray,
  IsIn,
  MaxLength,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { IsTargetNavPercent } from '../../common/validators/is-target-nav-percent.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import { SUPPORTED_BENCHMARKS } from '../../common/benchmarks';
import { AssetType } from '@prisma/client';

export { AssetType };

export class CreatePositionDto {
  @ApiProperty({
    description:
      'Stock ticker, crypto symbol, or (for CUSTOM) a free-text identifier chosen by the user.',
    example: 'AAPL',
  })
  @IsString()
  @MaxLength(50)
  ticker: string;

  @ApiProperty({
    description: 'Type of asset',
    enum: AssetType,
    example: AssetType.STOCK,
  })
  @IsEnum(AssetType)
  assetType: AssetType;

  @ApiProperty({
    description:
      'Foreign key to an Exchange row. Required for STOCK; must be omitted for CRYPTO. The server derives the exchange display name from this row.',
    example: 'cl1abcd2e0000xyz',
    required: false,
  })
  @IsOptional()
  @IsString()
  exchangeId?: string;

  @ApiProperty({
    description:
      'Canonical exchange-qualified symbol used to look up market data, e.g. "AAPL", "AAPL.MX", "2330.TW". Required for STOCK; must be omitted for CRYPTO.',
    example: 'AAPL',
    required: false,
  })
  @IsOptional()
  @IsString()
  canonicalSymbol?: string;

  @ApiProperty({
    description: 'Currency the asset is denominated in',
    example: 'USD',
    enum: SUPPORTED_CURRENCIES,
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @ApiProperty({
    description: 'Position entry date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
  })
  @IsDateString()
  entryDate: string;

  @ApiProperty({
    description: 'Position exit date and time (ISO 8601)',
    example: '2024-02-15T14:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  exitDate?: string;

  @ApiProperty({
    description: 'Initial stop loss price (decimal string)',
    type: String,
    example: '150.0',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  initialStopLoss?: string;

  @ApiProperty({
    description: 'Current stop loss price (decimal string)',
    type: String,
    example: '155.0',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  currentStopLoss?: string;

  @ApiProperty({
    description: 'Array of tag names associated with this position',
    type: [String],
    example: ['tech', 'growth'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags: string[] = [];

  @ApiProperty({
    description: 'Additional notes or remarks about the position',
    example: 'Long-term tech position',
    required: false,
  })
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({
    description:
      'Internal crypto asset ID (CRYPTO only). Required for unambiguous price lookup.',
    example: 'crypto_5bd9e24dd56f254b30c61e4692b8a77d',
    required: false,
  })
  @IsOptional()
  @IsString()
  cryptoAssetId?: string;

  @ApiProperty({
    description:
      'Free-text display name (CUSTOM only — STOCK/CRYPTO names resolve from the asset masters). Shown under the ticker like an asset-master name.',
    example: 'Vintage watch collection',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customName?: string;

  @ApiProperty({
    description:
      'Optional comparison-benchmark ticker. Must be one of the supported benchmarks.',
    example: 'SPY',
    enum: SUPPORTED_BENCHMARKS,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_BENCHMARKS)
  benchmark?: string | null;

  @ApiProperty({
    description:
      'Optional target allocation as a percent of NAV (decimal string, e.g. "12.34" = 12.34%). Between 0.01 and 100, at most 2 decimal places.',
    type: String,
    example: '12.34',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsTargetNavPercent()
  targetNavPercent?: string | null;
}
