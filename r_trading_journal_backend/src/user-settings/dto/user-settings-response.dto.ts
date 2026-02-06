import { ApiProperty } from '@nestjs/swagger';

export class UserSettingsResponseDto {
  @ApiProperty({ 
    description: 'Base currency for the portfolio', 
    example: 'USD'
  })
  currency: string;

  @ApiProperty({ 
    description: 'R percentage for risk calculations', 
    example: 1.0
  })
  rPercentage: number;

  @ApiProperty({ 
    description: 'Whether to include FX conversions in performance calculations', 
    example: true
  })
  includeFXInPerformance: boolean;
}

