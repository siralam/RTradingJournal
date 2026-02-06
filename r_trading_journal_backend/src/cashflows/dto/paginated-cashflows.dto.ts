import { ApiProperty } from '@nestjs/swagger';
import { CashflowResponseDto } from './cashflow-response.dto';

class PaginationDto {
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
    example: 150,
  })
  totalItems: number;

  @ApiProperty({
    description: 'Total number of pages',
    example: 3,
  })
  totalPages: number;
}

export class PaginatedCashflowsDto {
  @ApiProperty({
    description: 'Array of cashflows',
    type: [CashflowResponseDto],
  })
  data: CashflowResponseDto[];

  @ApiProperty({
    description: 'Pagination information',
    type: PaginationDto,
  })
  pagination: PaginationDto;
}

