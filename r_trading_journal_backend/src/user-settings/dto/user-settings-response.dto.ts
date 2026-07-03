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

  @ApiProperty({
    description:
      'Whether the user has reached their monthly AI usage cap. The UI uses ' +
      'this to disable the AI assistant input. The actual cap and spend are ' +
      'intentionally NOT exposed (server-internal).',
    example: false,
  })
  reachedAiUsageCap: boolean;

  @ApiProperty({
    description:
      'Whether the user holds the `access.admin` entitlement. Only gates the ' +
      'admin nav entry in the UI — the admin API stays server-guarded ' +
      '(AdminGuard, 404 for non-admins) regardless of this flag.',
    example: false,
  })
  isAdmin: boolean;
}
