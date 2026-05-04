import {
  IsString,
  IsOptional,
  IsArray,
  IsDateString,
  IsIn,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';

export class CreateFXConversionDto {
  @ApiProperty({
    description: 'Date of the FX conversion',
    example: '2024-01-15T10:30:00.000Z',
  })
  @IsDateString()
  date: string;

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

  @ApiProperty({
    description: 'Amount in target currency (decimal string)',
    type: String,
    example: '920.50',
  })
  @IsDecimalString()
  toAmount: string;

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
    example: 'Currency exchange for travel',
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
      'ID of the recurring FX conversion that generated this (if applicable)',
    example: '507f1f77bcf86cd799439011',
    required: false,
  })
  @IsOptional()
  @IsString()
  recurringFXConversionId?: string;
}
