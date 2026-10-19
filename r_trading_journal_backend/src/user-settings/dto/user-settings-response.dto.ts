import { ApiProperty } from '@nestjs/swagger';
import { PRICE_COLORS, THEMES } from '../constants';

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
      "Colour theme for the web app: 'light' or 'dark'. Null means the user has not chosen one (the web app renders it as light).",
    example: 'dark',
    enum: [...THEMES],
    nullable: true,
  })
  theme: string | null;

  @ApiProperty({
    description:
      "Colours for up / down moves in the web app: 'up-green' (green up, red down) or 'up-red' (red up, green down). Null means the user has not chosen one (the web app picks from the browser language).",
    example: 'up-green',
    enum: [...PRICE_COLORS],
    nullable: true,
  })
  priceColors: string | null;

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
      'Whether this deployment is CONFIGURED to store screenshot attachments ' +
      'on a support request. Reports credential presence, not reachability — ' +
      'a revoked token still reads true and uploads then report FAILED. A ' +
      'DEPLOYMENT capability, ' +
      'not a per-user one — it rides here because the client already fetches ' +
      'this payload on load, and a dedicated endpoint for one boolean would ' +
      'cost a second round-trip on every page. The Help & Feedback form hides ' +
      'its attachment control when false, rather than offering one that ' +
      'always fails.',
    example: true,
  })
  attachmentsEnabled: boolean;

  @ApiProperty({
    description:
      'Whether the user holds the `access.admin` entitlement. Only gates the ' +
      'admin nav entry in the UI — the admin API stays server-guarded ' +
      '(AdminGuard, 404 for non-admins) regardless of this flag.',
    example: false,
  })
  isAdmin: boolean;
}
