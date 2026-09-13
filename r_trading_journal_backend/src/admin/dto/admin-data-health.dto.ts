import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { MAX_ADMIN_DATA_HEALTH_PAGE_SIZE } from '../../common/pagination.constants';
import { PaginationMetadata } from '../../common/dto/pagination.dto';

export class AdminUnreconciledClosesQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_ADMIN_DATA_HEALTH_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ADMIN_DATA_HEALTH_PAGE_SIZE)
  pageSize: number = 50;
}

export class AdminUnreconciledCloseDto {
  @ApiProperty({
    description:
      'The history key the close is stored under (canonical symbol, e.g. "2828.HK").',
    example: '2828.HK',
  })
  ticker: string;

  @ApiProperty({
    description: 'The trading day the close belongs to, UTC "YYYY-MM-DD".',
    example: '2026-09-11',
  })
  date: string;

  @ApiProperty({
    description:
      'The stored close — our own post-session live price, not the provider’s settled bar (decimal string).',
    type: String,
    example: '85.18',
  })
  close: string;

  @ApiProperty({ description: 'Currency of `close`.', example: 'HKD' })
  currency: string;

  @ApiProperty({
    description:
      'Non-deleted STOCK positions (any user, open or closed) whose price history is this key. "0" is genuine — e.g. a benchmark nobody holds.',
    example: 2,
  })
  positionCount: number;

  @ApiProperty({
    description:
      'True when the key is on the benchmark whitelist, so every chart’s comparison line reads it regardless of holdings.',
    example: false,
  })
  isBenchmark: boolean;
}

/**
 * Provisional closes the provider never replaced with its settled bar within
 * `thresholdDays` (ADR-76). Newest first, so a newly broken symbol is on page
 * one even when a permanent backlog of old rows exists.
 */
export class AdminUnreconciledClosesResponseDto {
  @ApiProperty({
    description:
      'A row is listed once its date is more than this many days in the past.',
    example: 7,
  })
  thresholdDays: number;

  @ApiProperty({ type: [AdminUnreconciledCloseDto] })
  data: AdminUnreconciledCloseDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}
