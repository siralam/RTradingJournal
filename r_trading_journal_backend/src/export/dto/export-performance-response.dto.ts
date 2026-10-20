import { ApiProperty } from '@nestjs/swagger';

// Values are decimal strings (conventions #9) in the portfolio base currency.
// A day with no data has null values, never 0.

export class PerformanceExportRowDto {
  @ApiProperty({ description: 'UTC day, YYYY-MM-DD.', example: '2026-10-19' })
  date: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'NAV at the close.',
  })
  nav: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'P&L since the starting point (`anchorDate` close).',
  })
  pnl: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Time-weighted return since the starting point, as a fraction ' +
      '("0.0523" = 5.23%). Restarts at 0 if NAV falls to zero or below.',
  })
  twrrReturn: string | null;

  @ApiProperty({
    description:
      'False only for today (UTC): the day is not over, so its values are ' +
      'not final. Older days can also change later if late price data arrives.',
  })
  dayComplete: boolean;
}

export class PerformanceTodayDto {
  @ApiProperty({
    enum: ['live', 'lastClose'],
    description:
      '`live`: valued with live prices at export time, like the dashboard. ' +
      '`lastClose`: live prices were unavailable, so the last closing prices ' +
      'are used.',
  })
  valuation: 'live' | 'lastClose';

  @ApiProperty({
    nullable: true,
    type: Boolean,
    description:
      'Live only: true when the FX rates were last-known-good, not live ' +
      '(the FX provider was down). Null for `lastClose`.',
  })
  fxRatesStale: boolean | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Live only: when the FX rates used were published.',
  })
  fxRatesAsOf: string | null;
}

export class ExportPerformanceResponseDto {
  @ApiProperty({ description: 'Portfolio base currency.', example: 'USD' })
  currency: string;

  @ApiProperty({ description: 'Dates are UTC days.', example: 'UTC' })
  timezone: 'UTC';

  @ApiProperty({ example: 'TWRR' })
  method: 'TWRR';

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The window start used: a too-early start is moved up to the day ' +
      'before the first event; when the window ends before that (or there ' +
      'are no events) it is `to`.',
  })
  from: string | null;

  @ApiProperty({ nullable: true, type: String })
  to: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The day whose close is the 0% starting point. It can be before the ' +
      'first row (the day before the first deposit). Null when no day has a value.',
  })
  anchorDate: string | null;

  @ApiProperty({ description: 'When the export was made (ISO instant).' })
  generatedAt: string;

  @ApiProperty({ type: PerformanceTodayDto, nullable: true })
  today: PerformanceTodayDto | null;

  @ApiProperty({ type: [PerformanceExportRowDto] })
  data: PerformanceExportRowDto[];
}
