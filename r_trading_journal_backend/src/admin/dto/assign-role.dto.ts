import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString } from 'class-validator';

export class AssignRoleDto {
  @ApiProperty({
    description: 'The id of the role to assign to the user.',
    example: '7b1c…',
  })
  @IsString()
  roleId: string;

  @ApiProperty({
    description:
      'Optional ISO-8601 expiry instant. Omit (or null) for a grant that never ' +
      'expires. A past instant is treated as already-expired (resolver ignores it).',
    example: '2026-12-31T23:59:59.000Z',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsISO8601()
  expiresAt?: string | null;
}
