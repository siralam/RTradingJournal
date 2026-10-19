import { ApiProperty } from '@nestjs/swagger';
import { AssetType, TransactionType } from '@prisma/client';

export class TransactionResponseDto {
  @ApiProperty({
    description: 'Transaction unique identifier',
    example: '507f1f77bcf86cd799439011',
  })
  id: string;

  @ApiProperty({
    description: 'Portfolio ID this transaction belongs to',
    example: '507f1f77bcf86cd799439012',
  })
  portfolioId: string;

  @ApiProperty({
    description: 'Position ID this transaction belongs to',
    example: '507f1f77bcf86cd799439013',
  })
  positionId: string;

  @ApiProperty({
    description: 'Type of transaction',
    example: TransactionType.BUY,
    enum: TransactionType,
  })
  type: TransactionType;

  @ApiProperty({
    description: 'Stock ticker or crypto symbol',
    example: 'AAPL',
  })
  ticker: string;

  @ApiProperty({
    description: 'Type of asset',
    example: AssetType.STOCK,
    enum: AssetType,
  })
  assetType: AssetType;

  @ApiProperty({
    description:
      "The owning position's currency (entity-level amounts are shown in this " +
      'currency, never converted). Resolved from the position.',
    example: 'USD',
    nullable: true,
  })
  currency: string | null;

  @ApiProperty({
    description:
      'Human-readable asset (company) name, resolved server-side from the ' +
      'StockAsset / CryptoAsset master. Null when unknown or not yet fetched ' +
      '(gap policy — never fabricated). Only populated on the list endpoint.',
    example: 'Apple Inc.',
    nullable: true,
  })
  assetName: string | null;

  @ApiProperty({
    description: 'Transaction date and time',
    example: '2024-01-15T10:30:00.000Z',
  })
  date: string;

  @ApiProperty({
    description: 'Quantity of shares/units traded (decimal string)',
    type: String,
    example: '10',
    nullable: true,
  })
  quantity: string | null;

  @ApiProperty({
    description: 'Price per share/unit (decimal string)',
    type: String,
    example: '150.5',
    nullable: true,
  })
  price: string | null;

  @ApiProperty({
    description: 'Transaction fees (decimal string)',
    type: String,
    example: '1.99',
  })
  fees: string;

  @ApiProperty({
    description: 'Total transaction amount (decimal string)',
    type: String,
    example: '1506.99',
  })
  amount: string;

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
