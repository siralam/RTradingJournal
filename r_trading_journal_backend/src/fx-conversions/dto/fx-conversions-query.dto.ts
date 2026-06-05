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
import { MAX_FX_CONVERSION_PAGE_SIZE } from '../../common/pagination.constants';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';

/**
 * Only `date` is server-sortable. fromAmount / toAmount / transactionCost are
 * each in their own (possibly different) currency, so a currency-naive amount
 * sort would mislead — intentionally unsupported. Mirrors the cashflows /
 * transactions "only indexed columns" rule.
 */
export const FX_CONVERSION_SORT_BY = ['date'] as const;
export type FxConversionSortBy = (typeof FX_CONVERSION_SORT_BY)[number];

export const FX_CONVERSION_SORT_DIR = ['asc', 'desc'] as const;
export type FxConversionSortDir = (typeof FX_CONVERSION_SORT_DIR)[number];

/**
 * Query-string contract for `GET /fx-conversions`. Validation runs through the
 * global ValidationPipe (whitelist + forbidNonWhitelisted + transform).
 * Mirrors `CashflowsQueryDto` so the two list pages share one shape — the one
 * difference is the filter dimension: cashflows filter by TYPE, FX conversions
 * have no type, so they filter by CURRENCY (a row matches when the chosen
 * currency is its `fromCurrency` OR its `toCurrency`).
 */
export class FxConversionsQueryDto {
  @ApiPropertyOptional({
    enum: FX_CONVERSION_SORT_BY,
    description:
      'Column to sort by. Omit to use the default order (date desc, createdAt desc).',
  })
  @IsOptional()
  @IsIn(FX_CONVERSION_SORT_BY)
  sortBy?: FxConversionSortBy;

  @ApiPropertyOptional({ enum: FX_CONVERSION_SORT_DIR, default: 'desc' })
  @IsOptional()
  @IsIn(FX_CONVERSION_SORT_DIR)
  sortDir?: FxConversionSortDir;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_FX_CONVERSION_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_FX_CONVERSION_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({
    description:
      'Case-insensitive search across the from/to currency codes and remarks.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: SUPPORTED_CURRENCIES,
    description:
      'Currency filter: match rows whose fromCurrency OR toCurrency equals ' +
      'this code. Omit (or send nothing) for no currency restriction.',
  })
  @IsOptional()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @ApiPropertyOptional({
    description:
      'Inclusive lower bound on the conversion date, as a UTC instant (ISO ' +
      '8601). The frontend anchors this to the start of the chosen day in the ' +
      'user JOURNAL timezone (ADR-30) and it is compared directly.',
    example: '2026-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description:
      'EXCLUSIVE upper bound on the conversion date, as a UTC instant (ISO ' +
      '8601). The frontend sends the start of the day AFTER the chosen end day, ' +
      'in the JOURNAL timezone — half-open range [dateFrom, dateTo) (ADR-30).',
    example: '2027-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}
