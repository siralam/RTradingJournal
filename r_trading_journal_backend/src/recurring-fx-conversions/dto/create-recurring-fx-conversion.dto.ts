import {
  IsString,
  IsOptional,
  IsArray,
  IsDateString,
  IsIn,
  IsBoolean,
  IsInt,
  IsEnum,
  Min,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import { RecurrenceEndType, RecurrenceFrequency } from '@prisma/client';

export class CreateRecurringFXConversionDto {
  @ApiProperty({
    description: 'Source currency code',
    example: 'USD',
    enum: SUPPORTED_CURRENCIES,
  })
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  fromCurrency: string;

  @ApiProperty({
    description: 'Amount in source currency (decimal string)',
    type: String,
    example: '1000.00',
  })
  @IsDecimalString()
  fromAmount: string;

  @ApiProperty({
    description: 'Target currency code',
    example: 'EUR',
    enum: SUPPORTED_CURRENCIES,
  })
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  toCurrency: string;

  // No toAmount: the target amount of each generated occurrence is computed
  // from the LATEST FX rate at generation time (the future rate is unknowable),
  // so the template only carries the source amount + the two currencies.

  @ApiProperty({
    description: 'Currency code for transaction cost',
    example: 'USD',
    enum: SUPPORTED_CURRENCIES,
  })
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  transactionCostCurrency: string;

  @ApiProperty({
    description: 'Transaction cost amount (decimal string)',
    type: String,
    example: '5.00',
  })
  @IsDecimalString()
  transactionCost: string;

  @ApiProperty({
    description: 'Optional remarks',
    example: 'Monthly currency exchange',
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
  tags: string[] = [];

  @ApiProperty({
    description: 'Frequency of recurrence',
    example: RecurrenceFrequency.MONTHLY,
    enum: RecurrenceFrequency,
  })
  @IsEnum(RecurrenceFrequency)
  frequency: RecurrenceFrequency;

  @ApiProperty({
    description:
      'Interval for recurrence (e.g., 1 for every month, 2 for every 2 months)',
    example: 1,
  })
  @IsInt()
  @Min(1)
  interval: number;

  @ApiProperty({
    description: 'Start date for the recurring FX conversion',
    example: '2024-01-01T00:00:00.000Z',
  })
  @IsDateString()
  startDate: string;

  @ApiProperty({
    description: 'End type for the recurring FX conversion',
    example: RecurrenceEndType.NEVER,
    enum: RecurrenceEndType,
  })
  @IsEnum(RecurrenceEndType)
  endType: RecurrenceEndType;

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
    description: 'Whether the recurring FX conversion is active',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    description:
      'If true, immediately generate FX conversions from startDate up to today ' +
      'on creation (each at the latest FX rate — historical rates are not stored)',
    example: false,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  backfillFromStartDate?: boolean;
}
