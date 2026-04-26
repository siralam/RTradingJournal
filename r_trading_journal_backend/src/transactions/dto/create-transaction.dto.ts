import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsArray,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';

export enum TransactionType {
  BUY = 'BUY',
  SELL = 'SELL',
  DIVIDEND = 'DIVIDEND',
  OTHERS = 'OTHERS',
}

export enum AssetType {
  STOCK = 'STOCK',
  CRYPTO = 'CRYPTO',
}

export class CreateTransactionDto {
  @ApiProperty({
    description: 'Type of transaction',
    enum: TransactionType,
    example: TransactionType.BUY,
  })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
  })
  @IsString()
  ticker: string;

  @ApiProperty({
    description: 'Type of asset',
    enum: AssetType,
    example: AssetType.STOCK,
  })
  @IsEnum(AssetType)
  assetType: AssetType;

  @ApiProperty({
    description: 'Transaction date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
  })
  @IsDateString()
  date: string;

  @ApiProperty({
    description: 'Quantity of shares/units traded (decimal string)',
    type: String,
    example: '10',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  quantity?: string;

  @ApiProperty({
    description: 'Price per share/unit (decimal string)',
    type: String,
    example: '150.5',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  price?: string;

  @ApiProperty({
    description: 'Transaction fees (decimal string)',
    type: String,
    example: '1.99',
  })
  @IsDecimalString()
  fees: string;

  @ApiProperty({
    description: 'Total transaction amount (decimal string)',
    type: String,
    example: '1506.99',
  })
  @IsDecimalString()
  amount: string;

  @ApiProperty({
    description: 'Additional notes or remarks',
    example: 'Initial purchase',
    required: false,
  })
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({
    description: 'Array of tag names associated with this transaction',
    type: [String],
    example: ['tech', 'growth'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags: string[] = [];

  @ApiProperty({
    description: 'ID of the position this transaction belongs to',
    example: '507f1f77bcf86cd799439011',
  })
  @IsString()
  positionId: string;
}

