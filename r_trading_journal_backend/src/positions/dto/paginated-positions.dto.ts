import { ApiProperty } from '@nestjs/swagger';
import { EnrichedPositionResponseDto } from './enriched-position.dto';

export class PaginationMetadata {
  @ApiProperty({
    description: 'Current page number',
    example: 1,
  })
  page: number;

  @ApiProperty({
    description: 'Number of items per page',
    example: 50,
  })
  pageSize: number;

  @ApiProperty({
    description: 'Total number of items',
    example: 125,
  })
  totalItems: number;

  @ApiProperty({
    description: 'Total number of pages',
    example: 3,
  })
  totalPages: number;
}

export class PaginatedPositionsDto {
  @ApiProperty({
    description: 'Array of enriched positions (server-aggregated)',
    type: [EnrichedPositionResponseDto],
  })
  data: EnrichedPositionResponseDto[];

  @ApiProperty({
    description: 'Pagination metadata',
    type: PaginationMetadata,
  })
  pagination: PaginationMetadata;
}
