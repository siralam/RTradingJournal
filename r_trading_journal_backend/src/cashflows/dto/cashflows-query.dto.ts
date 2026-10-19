import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_CASHFLOW_PAGE_SIZE } from '../../common/pagination.constants';

/** Cashflow-type filter. `all` = no type restriction. */
export const CASHFLOW_FILTER = [
  'all',
  'deposit',
  'withdrawal',
  'cost',
  'profit',
] as const;
export type CashflowFilter = (typeof CASHFLOW_FILTER)[number];

/**
 * Only `date` is server-sortable. Amount is multi-currency, so a currency-naive
 * amount sort would mislead — intentionally unsupported. Mirrors the
 * transactions / closed-positions "only indexed columns" rule.
 */
export const CASHFLOW_SORT_BY = ['date'] as const;
export type CashflowSortBy = (typeof CASHFLOW_SORT_BY)[number];

export const CASHFLOW_SORT_DIR = ['asc', 'desc'] as const;
export type CashflowSortDir = (typeof CASHFLOW_SORT_DIR)[number];

/**
 * Query-string contract for `GET /cashflows`. Validation runs through the
 * global ValidationPipe (whitelist + forbidNonWhitelisted + transform).
 * Mirrors `TransactionsQueryDto` so the two list pages share one shape.
 */
export class CashflowsQueryDto {
  @ApiPropertyOptional({
    enum: CASHFLOW_SORT_BY,
    description:
      'Column to sort by. Omit to use the default order (date desc, createdAt desc).',
  })
  @IsOptional()
  @IsIn(CASHFLOW_SORT_BY)
  sortBy?: CashflowSortBy;

  @ApiPropertyOptional({ enum: CASHFLOW_SORT_DIR, default: 'desc' })
  @IsOptional()
  @IsIn(CASHFLOW_SORT_DIR)
  sortDir?: CashflowSortDir;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_CASHFLOW_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_CASHFLOW_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({
    description:
      'Case-insensitive search across cashflow type (exact enum), currency, ' +
      'and remarks.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: CASHFLOW_FILTER,
    default: 'all',
    description:
      'Cashflow-type filter: all | deposit | withdrawal | cost | profit.',
  })
  @IsOptional()
  @IsIn(CASHFLOW_FILTER)
  filter?: CashflowFilter;

  @ApiPropertyOptional({
    description:
      'Inclusive lower bound on the cashflow date, as a UTC instant (ISO ' +
      '8601). The frontend anchors this to the start of the chosen day in the ' +
      'user JOURNAL timezone (ADR-30) and it is compared directly.',
    example: '2026-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description:
      'EXCLUSIVE upper bound on the cashflow date, as a UTC instant (ISO ' +
      '8601). The frontend sends the start of the day AFTER the chosen end day, ' +
      'in the JOURNAL timezone — half-open range [dateFrom, dateTo) (ADR-30).',
    example: '2027-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}
