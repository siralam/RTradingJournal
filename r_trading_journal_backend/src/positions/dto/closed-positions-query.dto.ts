import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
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
}
