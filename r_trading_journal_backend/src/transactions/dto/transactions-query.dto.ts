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
import { MAX_TRANSACTION_PAGE_SIZE } from '../../common/pagination.constants';

/** Transaction-type outcome filter. `all` = no type restriction. */
export const TRANSACTION_FILTER = [
  'all',
  'buy',
  'sell',
  'dividend',
  'others',
] as const;
export type TransactionFilter = (typeof TRANSACTION_FILTER)[number];

/**
 * Only `date` is server-sortable. Market value / quantity / price are per-row
 * derived (and currency-naive), so sorting them server-side is intentionally
 * unsupported — mirrors the closed-positions "only indexed columns" rule.
 */
export const TRANSACTION_SORT_BY = ['date'] as const;
export type TransactionSortBy = (typeof TRANSACTION_SORT_BY)[number];

export const TRANSACTION_SORT_DIR = ['asc', 'desc'] as const;
export type TransactionSortDir = (typeof TRANSACTION_SORT_DIR)[number];

/**
 * Query-string contract for `GET /transactions`. Validation runs through the
 * global ValidationPipe (whitelist + forbidNonWhitelisted + transform).
 * Mirrors `ClosedPositionsQueryDto` so the two list pages share one shape.
 */
export class TransactionsQueryDto {
  @ApiPropertyOptional({
    enum: TRANSACTION_SORT_BY,
    description:
      'Column to sort by. Omit to use the default order (date desc, createdAt desc).',
  })
  @IsOptional()
  @IsIn(TRANSACTION_SORT_BY)
  sortBy?: TransactionSortBy;

  @ApiPropertyOptional({ enum: TRANSACTION_SORT_DIR, default: 'desc' })
  @IsOptional()
  @IsIn(TRANSACTION_SORT_DIR)
  sortDir?: TransactionSortDir;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_TRANSACTION_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_TRANSACTION_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({
    description:
      'Case-insensitive search across ticker, transaction type, remarks, and ' +
      'the asset (company) name resolved from the StockAsset / CryptoAsset master.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: TRANSACTION_FILTER,
    default: 'all',
    description:
      'Transaction-type filter: all | buy | sell | dividend | others.',
  })
  @IsOptional()
  @IsIn(TRANSACTION_FILTER)
  filter?: TransactionFilter;

  @ApiPropertyOptional({
    description:
      'Inclusive lower bound on the transaction date, as a UTC instant (ISO ' +
      '8601). The frontend anchors this to the start of the chosen day in the ' +
      'user JOURNAL timezone (ADR-30) and it is compared directly.',
    example: '2026-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description:
      'EXCLUSIVE upper bound on the transaction date, as a UTC instant (ISO ' +
      '8601). The frontend sends the start of the day AFTER the chosen end day, ' +
      'in the JOURNAL timezone — half-open range [dateFrom, dateTo) (ADR-30).',
    example: '2027-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}
