import { ApiProperty } from '@nestjs/swagger';
import {
  CashflowType,
  RecurrenceEndType,
  RecurrenceFrequency,
} from '@prisma/client';

export class RecurringCashflowResponseDto {
  @ApiProperty({
    description: 'Recurring cashflow ID',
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
    description: 'Frequency of recurrence',
    example: RecurrenceFrequency.MONTHLY,
    enum: RecurrenceFrequency,
  })
  frequency: RecurrenceFrequency;

  @ApiProperty({
    description: 'Interval for recurrence',
    example: 1,
  })
  interval: number;

  @ApiProperty({
    description: 'Start date for the recurring cashflow',
    example: '2024-01-01T00:00:00.000Z',
  })
  startDate: string;

  @ApiProperty({
    description: 'End type for the recurring cashflow',
    example: RecurrenceEndType.NEVER,
    enum: RecurrenceEndType,
  })
  endType: RecurrenceEndType;

  @ApiProperty({
    description: 'Number of occurrences',
    example: 12,
    nullable: true,
  })
  endCount: number | null;

  @ApiProperty({
    description: 'End date',
    example: '2024-12-31T23:59:59.999Z',
    nullable: true,
  })
  endDate: string | null;

  @ApiProperty({
    description: 'Whether the recurring cashflow is active',
    example: true,
  })
  isActive: boolean;

  @ApiProperty({
    description: 'Last date cashflows were generated up to',
    example: '2024-06-30T23:59:59.999Z',
    nullable: true,
  })
  lastGeneratedDate: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2024-01-15T10:30:00.000Z',
  })
  createdAt: string;

  @ApiProperty({
    description: 'Last update timestamp',
    example: '2024-01-15T10:30:00.000Z',
  })
  updatedAt: string;

  @ApiProperty({
    description:
      'Remaining execution count (only set when endType is AFTER_COUNT, null otherwise)',
    example: 8,
    nullable: true,
  })
  remainingCount: number | null;
}
