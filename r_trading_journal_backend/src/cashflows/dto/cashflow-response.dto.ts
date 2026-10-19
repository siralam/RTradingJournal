import { ApiProperty } from '@nestjs/swagger';
import { CashflowType } from '@prisma/client';

export class CashflowResponseDto {
  @ApiProperty({
    description: 'Cashflow ID',
    example: '507f1f77bcf86cd799439011',
  })
  id: string;

  @ApiProperty({
    description: 'Portfolio ID',
    example: '507f1f77bcf86cd799439012',
  })
  portfolioId: string;

  @ApiProperty({
    description: 'Type of cashflow',
    example: CashflowType.DEPOSIT,
    enum: CashflowType,
  })
  type: CashflowType;

  @ApiProperty({
    description: 'Date of the cashflow',
    example: '2024-01-15T10:30:00.000Z',
  })
  date: string;

  @ApiProperty({
    description: 'Currency code',
    example: 'USD',
  })
  currency: string;

  @ApiProperty({
    description: 'Amount of the cashflow (decimal string)',
    type: String,
    example: '1000.50',
  })
  amount: string;

  @ApiProperty({
    description: 'Optional remarks',
    example: 'Monthly salary deposit',
    nullable: true,
  })
  remarks: string | null;

  @ApiProperty({
    description: 'Array of tag IDs',
    example: ['tag1', 'tag2'],
  })
  tags: string[];

  @ApiProperty({
    description:
      'ID of the recurring cashflow that generated this (if applicable)',
    example: '507f1f77bcf86cd799439011',
    nullable: true,
  })
  recurringCashflowId: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt: string;
}
