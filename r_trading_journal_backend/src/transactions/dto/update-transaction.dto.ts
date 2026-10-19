import {
  IsString,
  IsEnum,
  IsDateString,
  IsOptional,
  IsArray,
} from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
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
    description: 'Quantity of shares/units traded (decimal string)',
    type: String,
    example: '10',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  quantity?: string | null;

  @ApiProperty({
    description: 'Price per share/unit (decimal string)',
    type: String,
    example: '150.5',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  price?: string | null;

  @ApiProperty({
    description: 'Transaction fees (decimal string)',
    type: String,
    example: '1.99',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  fees?: string;

  @ApiProperty({
    description: 'Total transaction amount (decimal string)',
    type: String,
    example: '1506.99',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  amount?: string;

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

  // positionId is intentionally NOT in this DTO. Transactions cannot be moved
  // between positions — to relocate a txn, the user must delete it and create
  // a new one. This invariant simplifies the Position denormalized-columns
  // hook (only one position needs recomputation per txn mutation).
}
