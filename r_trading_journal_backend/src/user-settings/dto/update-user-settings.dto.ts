import {
  IsString,
  IsBoolean,
  IsOptional,
  IsIn,
  MaxLength,
  Matches,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { IsIanaTimezone } from '../../common/validators/is-iana-timezone.validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  DISPLAY_NAME_ALLOWED_RE,
  DISPLAY_NAME_MAX_LENGTH,
  PRICE_COLORS,
  THEMES,
} from '../constants';
import type { PriceColors, Theme } from '../constants';
import { SUPPORTED_CURRENCIES } from '../../portfolio/constants';

export class UpdateUserSettingsDto {
  @ApiProperty({
    description: 'Base currency for the portfolio',
    example: 'USD',
    enum: [...SUPPORTED_CURRENCIES],
    required: false,
  })
  @IsOptional()
  @IsString()
  @IsIn(SUPPORTED_CURRENCIES)
  currency?: string;

  @ApiProperty({
    description: 'R percentage for risk calculations (0-100, decimal string)',
    type: String,
    example: '1.0',
    required: false,
  })
  @IsOptional()
  @IsDecimalString()
  rPercentage?: string;

  @ApiProperty({
    description:
      'Preferred UI language code. Null means follow browser locale.',
    example: 'en',
    enum: ['en', 'zh-TW'],
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(['en', 'zh-TW'])
  preferredLanguage?: string | null;

  @ApiProperty({
    description:
      'Colour theme for the web app. An explicit null clears the choice (the web app renders an unset theme as light).',
    example: 'dark',
    enum: [...THEMES],
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(THEMES)
  theme?: Theme | null;

  @ApiProperty({
    description:
      "Colours for up / down moves in the web app: 'up-green' (green up, red down) or 'up-red' (red up, green down). Null is not accepted: once chosen, a value can be changed but not cleared.",
    example: 'up-red',
    enum: [...PRICE_COLORS],
    required: false,
  })
  // Not @IsOptional(): that would also let `null` through. The web app has
  // no "go back to automatic" choice, so a saved value can only be replaced
  // by the other value. Only an omitted field (undefined) skips the check.
  @ValidateIf((o: UpdateUserSettingsDto) => o.priceColors !== undefined)
  @IsIn(PRICE_COLORS)
  priceColors?: PriceColors;

  @ApiProperty({
    description:
      "User's IANA timezone (e.g. 'Asia/Hong_Kong'). Canonicalised on write: case-insensitive input and aliases (e.g. 'utc', 'US/Eastern') are accepted and stored in their canonical form. Affects recurring-schedule fire times, frontend display, and the year-label returned by /portfolio/nav. Does NOT affect historical NAV math.",
    example: 'Asia/Hong_Kong',
    required: false,
  })
  @IsOptional()
  @IsIanaTimezone()
  timezone?: string;

  @ApiProperty({
    description:
      "Optional. When `true` and `timezone` is also being changed in this request, the user's active recurring cashflows and FX conversions have their startDate / endDate / lastGeneratedDate rebased so each one fires at the same wall-clock time in the new timezone (e.g. a 'daily at 09:00' schedule in HK becomes 'daily at 09:00' in the new TZ). When `false` (default) or omitted, existing schedules keep their previously-stored UTC instants — their wall-clock in the new timezone may differ. Ignored when `timezone` is not present in the body or when the canonicalised new timezone equals the current one.",
    example: false,
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  shiftRecurringSchedules?: boolean;

  @ApiProperty({
    description:
      'User display name shown in the UI. After Unicode NFC normalisation and trim, must be 1–50 characters and contain no control, zero-width, or bidi-override characters. An empty / whitespace-only string, or an explicit null, clears the field and the API falls back to the local part of the email.',
    example: 'Alice',
    required: false,
    nullable: true,
    maxLength: DISPLAY_NAME_MAX_LENGTH,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value as unknown;
    const normalised = value.normalize('NFC').trim();
    return normalised.length === 0 ? null : normalised;
  })
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(DISPLAY_NAME_MAX_LENGTH)
  @Matches(DISPLAY_NAME_ALLOWED_RE, {
    message:
      'displayName must not contain control, zero-width, or bidi-override characters',
  })
  displayName?: string | null;
}
