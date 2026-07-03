import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_ADMIN_USER_PAGE_SIZE } from '../../common/pagination.constants';

/**
 * Query-string contract for the admin `GET /admin/users` list. Same
 * pagination shape as the user-facing list endpoints; `search` is a
 * case-insensitive substring match on email OR name.
 */
export class AdminUsersQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: MAX_ADMIN_USER_PAGE_SIZE,
    default: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ADMIN_USER_PAGE_SIZE)
  pageSize: number = 50;

  @ApiPropertyOptional({
    description: 'Case-insensitive substring match on email or name.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
