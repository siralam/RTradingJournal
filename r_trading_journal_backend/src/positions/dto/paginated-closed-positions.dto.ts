import { ApiProperty } from '@nestjs/swagger';
import { ClosedPositionResponseDto } from './closed-position.dto';
import { PaginationMetadata } from '../../common/dto/pagination.dto';

/**
 * Server-sorted, server-paginated closed-position list. Sort happens at the
 * Postgres layer using one of the three partial indexes on Position; no
 * filtering, calculation, or aggregation in app code.
 */
export class PaginatedClosedPositionsDto {
  @ApiProperty({
    description: 'Array of closed positions (lean shape).',
    type: [ClosedPositionResponseDto],
  })
  data: ClosedPositionResponseDto[];

  @ApiProperty({
    description: 'Pagination metadata',
    type: PaginationMetadata,
  })
  pagination: PaginationMetadata;
}

/**
 * Sortable columns on the closed-position list. Each value is backed by a
 * partial index on `Position` (see migration `20260503000000_portfolio_balance_redesign`).
 * Adding a new sort target requires a corresponding partial index.
 */
export const CLOSED_POSITION_SORT_BY = [
  'entryDate',
  'lastTransactionDate',
  'realisedPnl',
] as const;
export type ClosedPositionSortBy = (typeof CLOSED_POSITION_SORT_BY)[number];

export const CLOSED_POSITION_SORT_DIR = ['asc', 'desc'] as const;
export type ClosedPositionSortDir = (typeof CLOSED_POSITION_SORT_DIR)[number];
