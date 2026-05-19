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
      'XIRR (money-weighted, annualised return) as a percent — same convention as Excel/Google Sheets XIRR multiplied by 100 (e.g. "12.34" means 12.34%). "0" when XIRR is undefined for the current cashflow series (e.g. no deposits yet, all flows on the same date, or NAV is zero).',
    type: String,
    example: '12.34',
  })
  xirr: string;

  @ApiProperty({
    description:
      'Projected annual return for the current calendar year, as a percent. Same money-weighted XIRR as `xirr`, but the current NAV is dated at this year’s 31 Dec instead of today — i.e. =XIRR(deposits ; NAV @ DATE(year,12,31)). Anchoring at year-end stretches the horizon to ~1 year so a few months of gains read as a realistic annual rate rather than an inflated short-horizon annualisation; resets each 1 Jan. Shares xirr’s "0" / "-100" fallbacks.',
    type: String,
    example: '9.13',
  })
  projectedAnnualReturn: string;

  @ApiProperty({
    description:
      'True calendar-YTD money-weighted return, as a percent. XIRR seeded with the opening NAV at the prior calendar year’s 31 Dec close as the first inflow (dated at the 1 Jan boundary — the windowed-return baseline rule: baseline on the close of the day before the window, never a day inside it, to avoid double-counting that day’s flows), this year’s external cashflows, and the live terminal NAV. Unlike `projectedAnnualReturn` (terminal anchored at year-end), this measures the actual return since 1 Jan. Shares xirr’s "0" / "-100" fallbacks; also "0" when the prior-year-end NAV is a data gap (a held position lacked price/FX) — never a fabricated number.',
    type: String,
    example: '7.42',
  })
  ytdReturn: string;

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
