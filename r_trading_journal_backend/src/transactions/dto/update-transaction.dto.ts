import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsNumber,
  IsArray,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { TransactionType, AssetType } from './create-transaction.dto';

export class UpdateTransactionDto {
  @ApiProperty({
    description: 'Type of transaction',
    enum: TransactionType,
    example: TransactionType.BUY,
    required: false,
  })
  @IsOptional()
  @IsEnum(TransactionType)
  type?: TransactionType;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
    required: false,
  })
  @IsOptional()
  @IsString()
  ticker?: string;

  @ApiProperty({
    description: 'Type of asset',
    enum: AssetType,
    example: AssetType.STOCK,
    required: false,
  })
  @IsOptional()
  @IsEnum(AssetType)
  assetType?: AssetType;

  @ApiProperty({
    description: 'Transaction date and time (ISO 8601)',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiProperty({
    description: 'Number of units/shares traded',
    example: 10,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  units?: number;

  @ApiProperty({
    description: 'Price per unit/share',
    example: 150.5,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  price?: number;

  @ApiProperty({
    description: 'Transaction fees',
    example: 1.99,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  fees?: number;

  @ApiProperty({
    description: 'Total transaction amount',
    example: 1506.99,
    required: false,
  })
  @IsOptional()
  @IsNumber()
  amount?: number;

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
  tags?: string[];

  @ApiProperty({
    description: 'ID of the position this transaction belongs to',
    example: '507f1f77bcf86cd799439011',
    required: false,
  })
  @IsOptional()
  @IsString()
  positionId?: string;
}

