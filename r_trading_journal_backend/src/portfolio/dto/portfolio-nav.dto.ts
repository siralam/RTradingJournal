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
      'True calendar-YTD money-weighted return as a percent — de-annualised XIRR, NON-annualised (the actual fraction earned this year, not extrapolated to a yearly rate). The XIRR series is the opening NAV at the prior calendar year’s 31 Dec close (capital-in, per the windowed-return baseline rule), then each YTD DEPOSIT/WITHDRAWAL at its own-date FX, then the live terminal NAV at now. Solve for the annualised rate `r`, then return `(1 + r)^(daysPassed / 365) − 1` × 100. Collapses to (NAV_now − NAV_open) / NAV_open when there are no flows; flows near the terminal date contribute essentially nothing to `r` (no late-flow dilution). "0" when the opening NAV is a §6.3 data gap, when a YTD flow has no historical FX rate, or when the XIRR solver has no sign change (undefined IRR). "-100" on a total loss with all-negative-flow series — never a fabricated number.',
    type: String,
    example: '7.42',
  })
  ytdReturn: string;

  @ApiProperty({
    description:
      'Year-to-date P&L value in base currency: (live NAV − opening NAV at prior year-end) − net external capital moved in/out since 1 Jan. DEPOSIT/WITHDRAWAL are the contribution baseline, never P&L; the − net-flows term removes them from the NAV delta. YTD flows are valued at each flow’s OWN-DATE historical FX (consistent with how the opening NAV sweep is FX-ed) — using today’s rate here would wrongly strip real FX P&L on deposited capital out of the result. "0" when the prior-year-end NAV is a §6.3 data gap or any YTD flow lacks a backfilled historical FX rate (never fabricated).',
    type: String,
    example: '12340.00',
  })
  ytdPnl: string;

  @ApiProperty({
    description:
      'P&L since inception, money-weighted, NON-annualised. Lifetime de-annualised XIRR: the series is every external DEPOSIT/WITHDRAWAL at its own-date FX + the live terminal NAV at now. Solve for the annualised rate `r`, then return `(1 + r)^(daysPassed / 365) − 1` × 100 where `daysPassed` is the span from the earliest external flow to now. XIRR’s discounting naturally prevents late cash flows from diluting the result: a flow near the terminal date contributes essentially nothing to the implied rate. "0" when there are no lifetime flows, when any flow lacks a backfilled historical FX rate, or when the solver has no sign change (e.g. brand-new same-day account with no period to measure). "-100" on a total loss with all-negative-flow series — never a fabricated number.',
    type: String,
    example: '31.70',
  })
  pnlSinceInceptionReturn: string;

  @ApiProperty({
    description: 'Sum of open positions’ market value in base currency.',
    type: String,
    example: '95430.50',
  })
  marketExposure: string;

  @ApiProperty({
    description:
      'Market exposure as a percent of NAV: marketExposure ÷ NAV × 100. The headline exposure figure (the exposure and cash values are supplementary). "0" when NAV ≤ 0.',
    type: String,
    example: '76.05',
  })
  exposurePercent: string;

  @ApiProperty({
    description:
      'Cash balance: Σ Balance.amount × FX (per-portfolio per-currency rows maintained by Cashflow / FXConversion / Transaction write hooks).',
    type: String,
    example: '30000.00',
  })
  cashBalance: string;
}
