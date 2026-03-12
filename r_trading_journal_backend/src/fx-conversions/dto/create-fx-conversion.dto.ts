import { IsString, IsNumber, IsOptional, IsArray, IsDateString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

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
  })
  @IsString()
  fromCurrency: string;

  @ApiProperty({
    description: 'Amount in source currency',
    example: 1000.00,
  })
  @IsNumber()
  fromAmount: number;

  @ApiProperty({
    description: 'Target currency code',
    example: 'EUR',
  })
  @IsString()
  toCurrency: string;

  @ApiProperty({
    description: 'Amount in target currency',
    example: 920.50,
  })
  @IsNumber()
  toAmount: number;

  @ApiProperty({
    description: 'Currency code for transaction cost',
    example: 'USD',
  })
  @IsString()
  transactionCostCurrency: string;

  @ApiProperty({
    description: 'Transaction cost amount',
    example: 5.00,
  })
  @IsNumber()
  transactionCost: number;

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
    description: 'ID of the recurring FX conversion that generated this (if applicable)',
    example: '507f1f77bcf86cd799439011',
    required: false,
  })
  @IsOptional()
  @IsString()
  recurringFXConversionId?: string;
}

