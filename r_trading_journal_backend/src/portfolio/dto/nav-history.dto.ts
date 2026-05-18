import { ApiProperty } from '@nestjs/swagger';

/**
 * One day of the historical equity curve. All numeric values are decimal
 * strings (project decimal contract). Currency is the portfolio base.
 */
export class NavHistoryPointDto {
  @ApiProperty({
    description: 'UTC calendar day, YYYY-MM-DD.',
    example: '2026-01-15',
  })
  date: string;

  @ApiProperty({
    description: 'Net Asset Value in base currency on this day.',
    type: String,
    example: '125430.50',
  })
  nav: string;

  @ApiProperty({
    description:
      'NAV minus net external contribution to date (Σ DEPOSIT − Σ WITHDRAWAL, each converted to base at its own date). PROFIT/COST and trade/FX cash are internal NAV growth, not external flows.',
    type: String,
    example: '12345.67',
  })
  pnl: string;
}

export class NavHistoryResponseDto {
  @ApiProperty({
    description:
      'One point per calendar day in the requested range, ascending.',
    type: [NavHistoryPointDto],
  })
  data: NavHistoryPointDto[];
}
