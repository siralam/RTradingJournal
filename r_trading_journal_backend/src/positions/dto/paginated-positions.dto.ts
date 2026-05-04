import { ApiProperty } from '@nestjs/swagger';
import { PositionResponseDto } from './position-response.dto';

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
    description:
      'Array of positions (raw — Step C will replace this with /positions/open and /positions/closed which return enriched + lean shapes respectively).',
    type: [PositionResponseDto],
  })
  data: PositionResponseDto[];

  @ApiProperty({
    description: 'Pagination metadata',
    type: PaginationMetadata,
  })
  pagination: PaginationMetadata;
}
