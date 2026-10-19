import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const CLOSED_POSITION_FILTER = ['all', 'wins', 'losses'] as const;
export type ClosedPositionFilter = (typeof CLOSED_POSITION_FILTER)[number];
import { Transform, Type } from 'class-transformer';
import { MAX_CLOSED_POSITION_PAGE_SIZE } from '../../common/pagination.constants';
import {
  CLOSED_POSITION_SORT_BY,
  CLOSED_POSITION_SORT_DIR,
} from './paginated-closed-positions.dto';
import type {
  ClosedPositionSortBy,
  ClosedPositionSortDir,
} from './paginated-closed-positions.dto';

/** Most tag ids one closed-positions request may filter by. */
export const MAX_CLOSED_POSITION_TAG_FILTER = 50;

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
      'Case-insensitive search across ticker, asset type, remarks, asset name, and tag name.',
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

  @ApiPropertyOptional({
    description:
      'Comma-separated tag ids. A position is kept only when it carries EVERY ' +
      'listed tag (AND), the same rule as the open-positions tag filter.',
    example:
      '0b6f4f8e-3c1a-4c2e-9a51-2f1d7c9e8b10,6a3e2d1c-7b8f-4e5d-a1c2-3b4d5e6f7a8b',
    type: String,
  })
  @IsOptional()
  // Accepts the comma form (`?tagIds=a,b`) and the repeated form
  // (`?tagIds=a&tagIds=b`, which arrives as an array); both are split, trimmed
  // and de-duplicated the same way. A non-string item is left for @IsUUID to
  // reject.
  @Transform(({ value }: { value: unknown }) => {
    const parts =
      typeof value === 'string'
        ? [value]
        : Array.isArray(value) &&
            value.every((v): v is string => typeof v === 'string')
          ? value
          : null;
    if (parts === null) return value;
    return [
      ...new Set(
        parts
          .flatMap((part) => part.split(','))
          .map((id) => id.trim())
          .filter((id) => id.length > 0),
      ),
    ];
  })
  @IsArray()
  @ArrayMaxSize(MAX_CLOSED_POSITION_TAG_FILTER)
  @IsUUID('all', { each: true })
  tagIds?: string[];
}
