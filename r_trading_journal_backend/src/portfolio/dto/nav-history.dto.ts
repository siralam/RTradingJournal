import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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

  @ApiPropertyOptional({
    description:
      "Tag-basket requests only (absent for the whole portfolio). Running total, in base currency, of the gross exposure OPENED by the basket's trades up to and including this day: for each BUY/SELL, the part of the quantity change that grows a position away from zero (the whole new side on a long/short flip; 0 for a trade that only reduces) × the trade price, converted at the trade's own date. No fees. Non-decreasing. A basket holds no cash, so a client measuring a daily return uses `previous nav + (this − previous openedExposureToDate)` as the base — money that enters the basket that day counts from the start of the day (ADR-46 amendment). A running total rather than a per-day amount so the difference between two points also covers omitted gap days.",
    type: String,
    example: '48210.00',
  })
  openedExposureToDate?: string;
}

/**
 * One backfill key the portfolio depends on whose historical data isn't yet
 * fully available. The dashboard/chart can show "building price history for
 * X…" instead of a blank/zero curve. Honest: still gaps for unknown days
 * (never fabricated 0), but the UI now distinguishes "backfill pending" from
 * "no activity" (design §6.6 part 2).
 */
export class PendingBackfillDto {
  @ApiProperty({
    description:
      'Backfill key — a stock canonicalSymbol/ticker, an internal `cryptoAssetId`, or an ISO 4217 currency code (FX). Same string the `backfill_state` row stores.',
    example: 'TSLA',
  })
  key: string;

  @ApiProperty({
    description:
      'ISO 8601 timestamp of the latest `backfill_state.updatedAt` — i.e. when this key entered or was last touched in its current PENDING / IN_PROGRESS state. The UI can derive "loading for N seconds" from it.',
    example: '2026-05-22T07:14:08.000Z',
  })
  since: string;
}

export class NavHistoryResponseDto {
  @ApiProperty({
    description:
      'One point per KNOWN-valued calendar day in the requested range, ' +
      'ascending. A gap day (held position with no price/FX yet) has NO ' +
      'point — never a fabricated 0 (ADR-06).',
    type: [NavHistoryPointDto],
  })
  data: NavHistoryPointDto[];

  @ApiProperty({
    description:
      'Keys this portfolio depends on whose backfill is not yet complete (status PENDING or IN_PROGRESS). Empty when everything the portfolio needs is DONE / EXHAUSTED. The list is purely informational — gapped days are still gapped (never 0); this field only tells the UI that some of those gaps are expected to fill shortly. Additive, non-breaking (design §6.6 part 2).',
    type: [PendingBackfillDto],
  })
  pending: PendingBackfillDto[];
}
