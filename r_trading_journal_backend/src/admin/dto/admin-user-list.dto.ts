import { ApiProperty } from '@nestjs/swagger';
import { PaginationMetadata } from '../../common/dto/pagination.dto';
import { AdminUserRoleDto } from './admin-user-response.dto';

/** One row of the admin `GET /admin/users` list. */
export class AdminUserListItemDto {
  @ApiProperty({ example: '7b1c…' })
  id: string;

  @ApiProperty({ example: 'friend@example.com' })
  email: string;

  @ApiProperty({ example: 'friend' })
  name: string;

  @ApiProperty({
    description: 'Signup instant (User.createdAt).',
    example: '2026-06-01T12:00:00.000Z',
  })
  createdAt: string;

  @ApiProperty({ type: [AdminUserRoleDto] })
  roles: AdminUserRoleDto[];
}

export class PaginatedAdminUsersDto {
  @ApiProperty({ type: [AdminUserListItemDto] })
  data: AdminUserListItemDto[];

  @ApiProperty({ type: PaginationMetadata })
  pagination: PaginationMetadata;
}
