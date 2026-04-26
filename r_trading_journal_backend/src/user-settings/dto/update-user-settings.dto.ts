import { IsString, IsBoolean, IsOptional, IsIn } from 'class-validator';
import { IsDecimalString } from '../../common/validators/is-decimal-string.validator';
import { ApiProperty } from '@nestjs/swagger';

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
}
