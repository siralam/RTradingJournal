import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { MAX_ADMIN_AI_USAGE_PAGE_SIZE } from '../../common/pagination.constants';
import { PaginationMetadata } from '../../common/dto/pagination.dto';

/** UTC "YYYY-MM" calendar-month bucket (the AiUsageLedger period format). */
export const PERIOD_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export class AdminAiUsageQueryDto {
  @ApiPropertyOptional({
    description:
      'UTC calendar month to report, "YYYY-MM". Omit for the current month.',
    example: '2026-07',
  })
  @IsOptional()
  @Matches(PERIOD_MONTH_PATTERN, {
    message: 'month must be a UTC calendar month in the form YYYY-MM',
  })
  month?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_ADMIN_AI_USAGE_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ADMIN_AI_USAGE_PAGE_SIZE)
  pageSize: number = 50;
}

export class AdminAiUsageRowDto {
  @ApiProperty({ example: '7b1c…' })
  userId: string;

  @ApiProperty({ example: 'friend@example.com' })
  email: string;

  @ApiProperty({ example: 'friend' })
  name: string;

  @ApiProperty({
    description: 'Accrued AI spend for the month, USD (decimal string).',
    type: String,
    example: '0.1234',
  })
  spentUsd: string;

  @ApiProperty({
    description:
      'The user’s composed effective monthly cap, USD (decimal string) — ' +
      'ONLY for the CURRENT month. Null for a past month: caps are a ' +
      'present-day attribute of the user’s roles and the historical cap is ' +
      'not stored, so reporting today’s cap against last month’s spend would ' +
      'fabricate a comparison (convention 14 spirit).',
    type: String,
    nullable: true,
    example: '1',
  })
  capUsd: string | null;
}

/**
 * The admin AI-usage month report: the standard pagination envelope plus the
 * month it covers and the month's TOTAL spend (whole month, not just this
 * page — the owner's OpenRouter-bill proxy). Rows are users with a ledger row
 * that month (no row = no spend = not listed), sorted by spend desc.
 */
export class AdminAiUsageResponseDto {
  @ApiProperty({ example: '2026-07' })
  month: string;

  @ApiProperty({
    description:
      'Total spend across ALL users for the month, USD (decimal string). ' +
      '"0" is genuine: an empty month has no spend.',
    type: String,
    example: '3.21',
  })
  totalSpentUsd: string;

  @ApiProperty({ type: [AdminAiUsageRowDto] })
  data: AdminAiUsageRowDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}
