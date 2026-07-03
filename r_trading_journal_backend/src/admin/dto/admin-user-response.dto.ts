import { ApiProperty } from '@nestjs/swagger';

export class AdminUserRoleDto {
  @ApiProperty({ example: '7b1c…' })
  roleId: string;

  @ApiProperty({ example: 'vip' })
  name: string;

  @ApiProperty({ example: 'VIP', nullable: true })
  label: string | null;

  @ApiProperty({
    description: 'When the role was granted (UserRole.createdAt).',
    example: '2026-06-01T12:00:00.000Z',
  })
  grantedAt: string;

  @ApiProperty({
    description: 'Null means the grant never expires.',
    example: null,
    nullable: true,
  })
  expiresAt: string | null;
}

/**
 * The result of an admin user-lookup: the user plus the roles they currently
 * hold (including expired ones, with their expiry, so the admin can see and
 * re-grant). No password / security fields are exposed.
 */
export class AdminUserResponseDto {
  @ApiProperty({ example: '7b1c…' })
  id: string;

  @ApiProperty({ example: 'friend@example.com' })
  email: string;

  @ApiProperty({ example: 'friend' })
  name: string;

  @ApiProperty({ type: [AdminUserRoleDto] })
  roles: AdminUserRoleDto[];
}
