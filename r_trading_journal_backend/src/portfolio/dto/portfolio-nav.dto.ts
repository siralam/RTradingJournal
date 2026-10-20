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
      'Total P&L since inception in base currency — NAV-identity form: live NAV minus the signed sum of lifetime DEPOSIT/WITHDRAWAL valued at each flow’s OWN-DATE FX (from `fx_rate_history`). Same shape and date-FX basis as `ytdPnl`, just over the lifetime window. Captures FX-revaluation P&L on foreign cash balances and on the cost basis of foreign positions held across time — which the older per-event form (Σ position.totalPnl + Σ (PROFIT − COST), all at today’s FX) structurally missed in multi-currency portfolios. PROFIT/COST cashflows are absorbed automatically through NAV. In a single-currency portfolio the two definitions agree. "0" when any lifetime flow lacks a backfilled historical FX rate (§6.3 gap) — never fabricated.',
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
      'True calendar-YTD MONEY-WEIGHTED return as a percent — de-annualised XIRR, NON-annualised (the actual fraction earned this year, not extrapolated to a yearly rate). The XIRR series is the opening NAV at the prior calendar year’s 31 Dec close (capital-in, per the windowed-return baseline rule), then each YTD DEPOSIT/WITHDRAWAL at its own-date FX, then the live terminal NAV at now. Solve for the annualised rate `r`, then return `(1 + r)^(daysPassed / 365) − 1` × 100. Collapses to (NAV_now − NAV_open) / NAV_open when there are no flows; flows near the terminal date contribute essentially nothing to `r` (no late-flow dilution). **`null`** (not "0") when the opening NAV is a §6.3 data gap or a YTD flow has no historical FX rate — a genuine gap must never read as a real flat-year result. "-100" on a total loss with all-negative-flow series. A genuinely flat/undefined-solver result is still a real "0".',
    type: String,
    nullable: true,
    example: '7.42',
  })
  ytdReturn: string | null;

  @ApiProperty({
    description:
      'True calendar-YTD TIME-WEIGHTED return (TWRR) as a percent, NON-annualised — the method-twin of `ytdReturn`. Geometrically links the daily sub-period growth factors `(NAV_b − ΔC)/NAV_a` over [prior-year-end close → now], where ΔC is each sub-period’s net external DEPOSIT/WITHDRAWAL at own-date FX. Neutralises the size and timing of cash flows (manager-skill view), unlike the money-weighted `ytdReturn`. **Lenient** on NAV data gaps (a missing-price day is chained across); **`null`** (not "0") when a YTD flow lacks a historical FX rate, when the opening anchor is a §6.3 gap, or when there is no measurable sub-period. On a zero-crossing (NAV through ≤ 0 then recovery) the series RESETS at recovery (see `twrr-calculator.ts`). Terminal total loss → "-100".',
    type: String,
    nullable: true,
    example: '7.05',
  })
  ytdReturnTwr: string | null;

  @ApiProperty({
    description:
      'Year-to-date P&L value in base currency: (live NAV − opening NAV at prior year-end) − net external capital moved in/out since 1 Jan. DEPOSIT/WITHDRAWAL are the contribution baseline, never P&L; the − net-flows term removes them from the NAV delta. YTD flows are valued at each flow’s OWN-DATE historical FX (consistent with how the opening NAV sweep is FX-ed) — using today’s rate here would wrongly strip real FX P&L on deposited capital out of the result. "0" when the prior-year-end NAV is a §6.3 data gap or any YTD flow lacks a backfilled historical FX rate (never fabricated).',
    type: String,
    example: '12340.00',
  })
  ytdPnl: string;

  @ApiProperty({
    description:
      'P&L since inception, MONEY-WEIGHTED, NON-annualised. Lifetime de-annualised XIRR: the series is every external DEPOSIT/WITHDRAWAL at its own-date FX + the live terminal NAV at now. Solve for the annualised rate `r`, then return `(1 + r)^(daysPassed / 365) − 1` × 100 where `daysPassed` is the span from the earliest external flow to now. XIRR’s discounting naturally prevents late cash flows from diluting the result: a flow near the terminal date contributes essentially nothing to the implied rate. **`null`** (not "0") when there are no lifetime flows or any flow lacks a backfilled historical FX rate. "-100" on a total loss with all-negative-flow series. A genuinely flat/undefined-solver result is still a real "0".',
    type: String,
    nullable: true,
    example: '31.70',
  })
  pnlSinceInceptionReturn: string | null;

  @ApiProperty({
    description:
      'P&L since inception, TIME-WEIGHTED (TWRR), NON-annualised — the method-twin of `pnlSinceInceptionReturn`. Geometrically links the daily sub-period growth factors `(NAV_b − ΔC)/NAV_a` from the first day the portfolio held value through now, neutralising the size/timing of external DEPOSIT/WITHDRAWAL (valued at own-date FX). The inception baseline is the first day NAV > 0 (no return exists before any capital). **Lenient** on NAV data gaps (chained across); **`null`** (not "0") when a lifetime flow lacks a historical FX rate or there is no measurable sub-period. Zero-crossing → reset at recovery (see `twrr-calculator.ts`). Terminal total loss → "-100".',
    type: String,
    nullable: true,
    example: '28.90',
  })
  pnlSinceInceptionReturnTwr: string | null;

  @ApiProperty({
    description:
      'P&L since the PREVIOUS DAY’S CLOSE, in base currency: live NAV − the prior UTC day’s closing NAV − the net DEPOSIT/WITHDRAWAL dated that day or later. Subtracting the flows is what keeps a deposit from reading as profit; PROFIT/COST and FX conversions are already absorbed through NAV and are deliberately not subtracted again. **`null`** (never a fabricated "0", unlike the older `ytdPnl` / `totalPnl`) when the portfolio has no activity, or when the prior day’s NAV row is missing inside the portfolio’s lifetime. A prior day BEFORE inception is not a gap — that NAV is provably 0 — so day 1 reports a real value. Note a missing PRICE does NOT produce `null` here: the daily sweep carries the last known close forward, so the window is “since the previous VALUED close”, which for stock holdings spans the weekend on a Monday (Sat/Sun therefore read ≈ "0"; crypto has genuine 7-day closes and does move). Definition, the flow cut, the FX basis and the accepted residuals: `API_CONTRACTS.md` (GET /portfolio/nav, `dayPnl`).',
    type: String,
    nullable: true,
    example: '432.10',
  })
  dayPnl: string | null;

  @ApiProperty({
    description:
      '`dayPnl` as a PERCENT of the prior day’s closing NAV — deliberately a percent, like every other rate on this response (`xirr`, `ytdReturn`, `exposurePercent`), not a fraction. **`null`** whenever `dayPnl` is null, and additionally when the prior day’s NAV is ≤ 0 (no measurable base) — in that case the money value is still a real fact and is still returned. A genuinely flat day is a real "0". The denominator is the prior close alone, so a tiny prior NAV refunded today can print a very large percent beside a sane money figure.',
    type: String,
    nullable: true,
    example: '0.35',
  })
  dayPnlReturn: string | null;

  @ApiProperty({
    description:
      'Portfolio inception day as an ISO calendar date (`YYYY-MM-DD`, UTC): the day of the earliest transaction, cashflow, or FX-conversion event. Drives the dashboard\'s "since {date}" caption next to the since-inception return. Deliberately the FIRST-ACTIVITY day — a method-neutral "the portfolio began here" date that can be broader than the since-inception return\'s own measurement window (the money-weighted XIRR anchors on the earliest external DEPOSIT/WITHDRAWAL; TWRR on the first NAV>0 day). Not a bug: a single caption date cannot match both methods, so the portfolio\'s first activity is used. `null` for a portfolio with no activity yet — never a fabricated date.',
    type: String,
    nullable: true,
    example: '2024-03-12',
  })
  inceptionDate: string | null;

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

  @ApiProperty({
    description:
      "Server-computed UTC calendar year of the YTD window — `new Date().getUTCFullYear()`. Returned so the web UI can label cards like 'YTD 2026' with the same year boundary the math uses, instead of inferring from a browser clock that may roll over a few hours before/after the server. Crosses to the next year at exactly UTC 00:00 on 1 Jan, consistent with the locked-in UTC daily cutoff invariant.",
    type: Number,
    example: 2026,
  })
  currentYear: number;

  @ApiProperty({
    description:
      'Whether the portfolio has at least one (non-soft-deleted) Transaction. `false` marks a brand-new user — the web shows the dashboard first-run / onboarding takeover instead of all-zero KPIs. A raw domain fact (not the UI `isFirstRun` concept); a cash-only portfolio with deposits but no trades is still `false`.',
    type: Boolean,
    example: false,
  })
  hasTransactions: boolean;

  @ApiProperty({
    description:
      'When the FX rates behind the base-currency figures were observed ' +
      '(ISO 8601). Null when no FX was needed (single-currency portfolio) or ' +
      'the vintage is unknown — never a fabricated timestamp.',
    example: '2026-08-27T15:04:05.000Z',
    nullable: true,
  })
  fxRatesAsOf: string | null;

  @ApiProperty({
    description:
      'True when those rates came from the last-known-good store because the ' +
      'live FX provider was unavailable (only reachable after a sustained ' +
      'outage — the rate cache TTL is 15 minutes). A raw fact about which ' +
      'path served the rates; the client decides how to surface it.',
    example: false,
  })
  fxRatesStale: boolean;
}
