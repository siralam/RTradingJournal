import { ApiProperty } from '@nestjs/swagger';

/**
 * Aggregated portfolio metrics expressed in the user's base currency.
 * All values are decimal strings with at most 20 decimal places.
 */
export class PortfolioNavResponseDto {
  @ApiProperty({
    description: 'Net Asset Value: cash balance + open positions market value.',
    type: String,
    example: '125430.50',
  })
  nav: string;

  @ApiProperty({
    description:
      'Total P&L in base currency. Σ position.totalPnl (open + closed; includes DIVIDEND/OTHERS via the per-position accumulator) + Σ PROFIT cashflows − Σ COST cashflows. All FX-converted.',
    type: String,
    example: '12345.67',
  })
  totalPnl: string;

  @ApiProperty({
    description:
      'Time-Weighted Rate of Return as a percent (e.g. "12.34" means 12.34%).',
    type: String,
    example: '12.34',
  })
  twrr: string;

  @ApiProperty({
    description: 'Sum of open positions’ market value in base currency.',
    type: String,
    example: '95430.50',
  })
  marketExposure: string;

  @ApiProperty({
    description:
      'Cash balance: Σ Balance.amount × FX (per-portfolio per-currency rows maintained by Cashflow / FXConversion / Transaction write hooks).',
    type: String,
    example: '30000.00',
  })
  cashBalance: string;
}
