import { ApiPropertyOptional } from '@nestjs/swagger';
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

export const CLOSED_POSITION_FILTER = ['all', 'wins', 'losses'] as const;
export type ClosedPositionFilter = (typeof CLOSED_POSITION_FILTER)[number];
import { Type } from 'class-transformer';
import { MAX_CLOSED_POSITION_PAGE_SIZE } from '../../common/pagination.constants';
import {
  CLOSED_POSITION_SORT_BY,
  CLOSED_POSITION_SORT_DIR,
} from './paginated-closed-positions.dto';
import type {
  ClosedPositionSortBy,
  ClosedPositionSortDir,
} from './paginated-closed-positions.dto';

/**
 * Query-string contract for `GET /positions/closed`. Validation runs through
 * the global ValidationPipe (whitelist + forbidNonWhitelisted + transform).
 */
export class ClosedPositionsQueryDto {
  @ApiPropertyOptional({
    enum: CLOSED_POSITION_SORT_BY,
    description:
      'Column to sort by. Omit to use the default order (entryDate desc, createdAt desc).',
  })
  @IsOptional()
  @IsIn(CLOSED_POSITION_SORT_BY)
  sortBy?: ClosedPositionSortBy;

  @ApiPropertyOptional({
    enum: CLOSED_POSITION_SORT_DIR,
    default: 'desc',
  })
  @IsOptional()
  @IsIn(CLOSED_POSITION_SORT_DIR)
  sortDir?: ClosedPositionSortDir;

  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_CLOSED_POSITION_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_CLOSED_POSITION_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({
    description:
      'Case-insensitive search across ticker, asset type, and remarks.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    enum: CLOSED_POSITION_FILTER,
    default: 'all',
    description:
      'Realised-P&L outcome filter: all | wins (realisedPnl > 0) | losses (realisedPnl < 0).',
  })
  @IsOptional()
  @IsIn(CLOSED_POSITION_FILTER)
  filter?: ClosedPositionFilter;

  @ApiPropertyOptional({
    description:
      'Inclusive lower bound on the close date (lastTransactionDate), as a UTC ' +
      'instant (ISO 8601). The frontend anchors this to the start of the chosen ' +
      'day in the user JOURNAL timezone (ADR-30) and it is compared directly — ' +
      'NOT re-derived as a UTC calendar day.',
    example: '2026-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description:
      'EXCLUSIVE upper bound on the close date (lastTransactionDate), as a UTC ' +
      'instant (ISO 8601). The frontend sends the start of the day AFTER the ' +
      'chosen end day, in the JOURNAL timezone, so the whole end day is included ' +
      '— half-open range [dateFrom, dateTo) (ADR-30).',
    example: '2027-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;
}
