import {
  IsString,
  IsOptional,
  IsArray,
  IsDateString,
  IsIn,
  IsEnum,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';
import { CashflowType } from '@prisma/client';

export { CashflowType };

export class CreateCashflowDto {
  @ApiProperty({
    description: 'Type of cashflow',
    example: CashflowType.DEPOSIT,
    enum: CashflowType,
  })
  @IsEnum(CashflowType)
  type: CashflowType;

  @ApiProperty({
    description: 'Date of the cashflow',
    example: '2024-01-15T10:30:00.000Z',
  })
  @IsDateString()
  date: string;

  @ApiProperty({
    description: 'Currency code',
    example: 'USD',
    enum: SUPPORTED_CURRENCIES,
  })
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  currency: string;

  @ApiProperty({
    description: 'Amount of the cashflow (decimal string)',
    type: String,
    example: '1000.50',
  })
  @IsDecimalString()
  amount: string;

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
  tags: string[] = [];

  @ApiProperty({
    description:
      'ID of the recurring cashflow that generated this (if applicable)',
    example: '507f1f77bcf86cd799439011',
    required: false,
  })
  @IsOptional()
  @IsString()
  recurringCashflowId?: string;
}
