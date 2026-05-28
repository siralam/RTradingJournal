import {
  IsString,
  IsDateString,
  IsOptional,
  IsArray,
  IsIn,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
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
}
