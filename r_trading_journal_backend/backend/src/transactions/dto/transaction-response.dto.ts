import { ApiProperty } from '@nestjs/swagger';

export class TransactionResponseDto {
  @ApiProperty({
    description: 'Transaction unique identifier',
    example: '507f1f77bcf86cd799439011',
  })
  id: string;

  @ApiProperty({
    description: 'User ID who owns this transaction',
    example: '507f1f77bcf86cd799439012',
  })
  userId: string;

  @ApiProperty({
    description: 'Position ID this transaction belongs to',
    example: '507f1f77bcf86cd799439013',
  })
  positionId: string;

  @ApiProperty({
    description: 'Type of transaction',
    example: 'BUY',
  })
  type: string;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
  })
  ticker: string;

  @ApiProperty({
    description: 'Type of asset',
    example: 'STOCK',
  })
  assetType: string;

  @ApiProperty({
    description: 'Transaction date and time',
    example: '2024-01-15T10:30:00.000Z',
  })
  date: string;

  @ApiProperty({
    description: 'Number of units/shares traded',
    example: 10,
    nullable: true,
  })
  units: number | null;

  @ApiProperty({
    description: 'Price per unit/share',
    example: 150.5,
    nullable: true,
  })
  price: number | null;

  @ApiProperty({
    description: 'Transaction fees',
    example: 1.99,
  })
  fees: number;

  @ApiProperty({
    description: 'Total transaction amount',
    example: 1506.99,
  })
  amount: number;

  @ApiProperty({
    description: 'Additional notes or remarks',
    example: 'Initial purchase',
    nullable: true,
  })
  remarks: string | null;

  @ApiProperty({
    description: 'Array of tag names',
    type: [String],
    example: ['tech', 'growth'],
  })
  tags: string[];

  @ApiProperty({
    description: 'Transaction creation timestamp',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt: string;
}

