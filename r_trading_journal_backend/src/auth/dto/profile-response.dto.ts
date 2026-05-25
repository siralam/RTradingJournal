import { ApiProperty } from '@nestjs/swagger';

export class LinkedProviderDto {
  @ApiProperty({ example: 'google' })
  provider!: string;

  @ApiProperty({
    description:
      'Email captured from the provider at link time. Informational only.',
    nullable: true,
    required: false,
    type: String,
  })
  email!: string | null;

  @ApiProperty({ example: '2026-05-25T10:30:00.000Z' })
  linkedAt!: Date;
}

export class ProfileResponseDto {
  @ApiProperty({ example: '507f1f77bcf86cd799439011' })
  id!: string;

  @ApiProperty({ example: 'user@example.com' })
  email!: string;

  @ApiProperty({ example: 'John Doe' })
  name!: string;

  @ApiProperty({ example: '2024-01-15T10:30:00.000Z' })
  createdAt!: Date;

  @ApiProperty({ example: '2024-01-15T10:30:00.000Z' })
  updatedAt!: Date;

  @ApiProperty({
    description:
      'True when the user has a local password set. False for accounts that signed up via a federated provider (e.g. Google) and have not yet set one.',
    example: true,
  })
  hasPassword!: boolean;

  @ApiProperty({
    description: 'External identity providers linked to this account.',
    type: [LinkedProviderDto],
  })
  linkedProviders!: LinkedProviderDto[];
}
