import { ApiProperty } from '@nestjs/swagger';
import { TransactionResponseDto } from './transaction-response.dto';
import { PaginationMetadata } from '../../common/dto/pagination.dto';

export class PaginatedTransactionsDto {
  @ApiProperty({
    description: 'Array of transactions',
    type: [TransactionResponseDto],
  })
  data: TransactionResponseDto[];

  @ApiProperty({
    description: 'Pagination metadata',
    type: PaginationMetadata,
  })
  pagination: PaginationMetadata;
}
