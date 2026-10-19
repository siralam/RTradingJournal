import {
  IsString,
  IsDateString,
  IsOptional,
  IsArray,
  IsIn,
  MaxLength,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { IsTargetNavPercent } from '../../common/validators/is-target-nav-percent.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_BENCHMARKS } from '../../common/benchmarks';

export class UpdatePositionDto {
  @ApiProperty({
    description: 'Position entry date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  entryDate?: string;

  @ApiProperty({
    description: 'Initial stop loss price (decimal string)',
    type: String,
    example: '150.0',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  initialStopLoss?: string | null;

  @ApiProperty({
    description: 'Current stop loss price (decimal string)',
    type: String,
    example: '155.0',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  currentStopLoss?: string | null;

  @ApiProperty({
    description: 'Array of tag names associated with this position',
    type: [String],
    example: ['tech', 'growth'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({
    description: 'Additional notes or remarks about the position',
    example: 'Long-term tech position',
    required: false,
  })
  @IsOptional()
  @IsString()
  remarks?: string;

  // `@IsOptional` short-circuits on BOTH undefined (omit) and null (explicit
  // clear), so a cleared name reaches the service as null — never silently
  // dropped (emptiness-is-not-absence).
  @ApiProperty({
    description:
      'Free-text display name (CUSTOM positions only — rejected for STOCK/CRYPTO). Pass null to clear.',
    example: 'Vintage watch collection',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customName?: string | null;

  // `@IsOptional` short-circuits on BOTH undefined (omit benchmark) and null
  // (explicit clear), so neither needs its own decorator. A string value runs
  // the @IsString + @IsIn chain.
  @ApiProperty({
    description:
      'Optional comparison-benchmark ticker. Must be one of the supported benchmarks. Pass null to clear.',
    example: 'SPY',
    enum: SUPPORTED_BENCHMARKS,
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_BENCHMARKS)
  benchmark?: string | null;

  // `@IsOptional` short-circuits on BOTH undefined (omit) and null (explicit
  // clear), so neither needs its own decorator. A string value runs the range
  // check.
  @ApiProperty({
    description:
      'Optional target allocation as a percent of NAV (decimal string, e.g. "12.34" = 12.34%). Between 0.01 and 100, at most 2 decimal places. Pass null to clear.',
    type: String,
    example: '12.34',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsTargetNavPercent()
  targetNavPercent?: string | null;
}
