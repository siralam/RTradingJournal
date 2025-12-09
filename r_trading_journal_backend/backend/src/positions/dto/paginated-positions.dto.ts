import { PositionResponseDto } from './position-response.dto';

export class PaginationMetadata {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export class PaginatedPositionsDto {
  data: PositionResponseDto[];
  pagination: PaginationMetadata;
}

