import { IsString, IsNumber, IsBoolean, IsOptional, Min, Max, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateUserSettingsDto {
  @ApiProperty({ 
    description: 'Base currency for the portfolio', 
    example: 'USD',
    enum: ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF', 'HKD'],
    required: false
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ 
    description: 'R percentage for risk calculations (0-100)', 
    example: 1.0,
    minimum: 0,
    maximum: 100,
    required: false
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  rPercentage?: number;

  @ApiProperty({ 
    description: 'Whether to include FX conversions in performance calculations', 
    example: true,
    required: false
  })
  @IsOptional()
  @IsBoolean()
  includeFXInPerformance?: boolean;

  @ApiProperty({
    description: 'Preferred UI language code. Null means follow browser locale.',
    example: 'en',
    enum: ['en', 'zh-TW'],
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsIn(['en', 'zh-TW'])
  preferredLanguage?: string | null;
}

