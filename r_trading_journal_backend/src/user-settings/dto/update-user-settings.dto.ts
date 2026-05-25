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
import { ApiProperty } from '@nestjs/swagger';
import { DISPLAY_NAME_ALLOWED_RE, DISPLAY_NAME_MAX_LENGTH } from '../constants';

export class UpdateUserSettingsDto {
  @ApiProperty({
    description: 'Base currency for the portfolio',
    example: 'USD',
    enum: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'HKD'],
    required: false,
  })
  @IsOptional()
  @IsString()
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
      'Whether to include FX conversions in performance calculations',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  includeFXInPerformance?: boolean;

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
