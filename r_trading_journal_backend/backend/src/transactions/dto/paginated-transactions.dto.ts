import { TransactionResponseDto } from './transaction-response.dto';

export class PaginationMetadata {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export class PaginatedTransactionsDto {
  data: TransactionResponseDto[];
  pagination: PaginationMetadata;
}

