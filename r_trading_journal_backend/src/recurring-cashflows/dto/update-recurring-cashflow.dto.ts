import {
  IsString,
  IsOptional,
  IsArray,
  IsDateString,
  IsIn,
  IsBoolean,
  IsInt,
  Min,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';

export class UpdateRecurringCashflowDto {
  @ApiProperty({
    description: 'Type of cashflow',
    example: 'DEPOSIT',
    enum: ['DEPOSIT', 'WITHDRAWAL', 'COST', 'PROFIT'],
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(['DEPOSIT', 'WITHDRAWAL', 'COST', 'PROFIT'])
  type?: string;

  @ApiProperty({
    description: 'Currency code',
    example: 'USD',
    enum: SUPPORTED_CURRENCIES,
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @ApiProperty({
    description: 'Amount of the cashflow (decimal string)',
    type: String,
    example: '1000.50',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  amount?: string;

  @ApiProperty({
    description: 'Optional remarks',
    example: 'Monthly salary deposit',
    required: false,
  })
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({
    description: 'Array of tag IDs',
    example: ['tag1', 'tag2'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiProperty({
    description: 'Frequency of recurrence',
    example: 'MONTHLY',
    enum: ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'],
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'])
  frequency?: string;

  @ApiProperty({
    description:
      'Interval for recurrence (e.g., 1 for every month, 2 for every 2 months)',
    example: 1,
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  interval?: number;

  @ApiProperty({
    description: 'Start date for the recurring cashflow',
    example: '2024-01-01T00:00:00.000Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiProperty({
    description: 'End type for the recurring cashflow',
    example: 'NEVER',
    enum: ['NEVER', 'AFTER_COUNT', 'ON_DATE'],
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(['NEVER', 'AFTER_COUNT', 'ON_DATE'])
  endType?: string;

  @ApiProperty({
    description: 'Number of occurrences (required if endType is AFTER_COUNT)',
    example: 12,
    required: false,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  endCount?: number;

  @ApiProperty({
    description: 'End date (required if endType is ON_DATE)',
    example: '2024-12-31T23:59:59.999Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiProperty({
    description: 'Whether the recurring cashflow is active',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
