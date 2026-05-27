import { ApiProperty } from '@nestjs/swagger';

export class UserSettingsResponseDto {
  @ApiProperty({
    description: 'Base currency for the portfolio',
    example: 'USD',
  })
  currency: string;

  @ApiProperty({
    description: 'R percentage for risk calculations (decimal string)',
    type: String,
    example: '1.0',
  })
  rPercentage: string;

  @ApiProperty({
    description:
      'Whether to include FX conversions in performance calculations',
    example: true,
  })
  includeFXInPerformance: boolean;

  @ApiProperty({
    description: 'User subscription tier (read-only)',
    example: 'FREE',
    enum: ['FREE', 'PREMIUM'],
  })
  subscriptionTier: string;

  @ApiProperty({
    description:
      'Preferred UI language code. Null means follow browser locale.',
    example: 'en',
    nullable: true,
  })
  preferredLanguage: string | null;

  @ApiProperty({
    description:
      'Resolved display name for the user. Falls back to the portion of the email before "@" when the user has not set one.',
    example: 'alice',
  })
  displayName: string;

  @ApiProperty({
    description:
      "User's IANA timezone (canonical form, e.g. 'Asia/Hong_Kong'). Defaults to 'UTC' for users who have not set one.",
    example: 'Asia/Hong_Kong',
  })
  timezone: string;
}
