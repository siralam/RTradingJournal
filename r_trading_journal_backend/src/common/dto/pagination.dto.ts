import { ApiProperty } from '@nestjs/swagger';

/**
 * Shared pagination metadata for paginated list responses.
 * Response shape: `{ data: T[], pagination: PaginationMetadata }`.
 */
export class PaginationMetadata {
  @ApiProperty({ description: 'Current page number', example: 1 })
  page: number;

  @ApiProperty({ description: 'Number of items per page', example: 50 })
  pageSize: number;

  @ApiProperty({ description: 'Total number of items', example: 125 })
  totalItems: number;

  @ApiProperty({ description: 'Total number of pages', example: 3 })
  totalPages: number;
}
