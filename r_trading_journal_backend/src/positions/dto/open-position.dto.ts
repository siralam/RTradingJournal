import { ApiProperty } from '@nestjs/swagger';
import { PositionResponseDto } from './position-response.dto';

/**
 * Open position enriched with server-computed aggregation fields.
 * Returned by `GET /positions/open`.
 *
 * Unlike `ClosedPositionResponseDto`, this shape is NAV-aware: percentOfNav
 * and positionSizeInR are computed against the same single-pass NAV used by
 * `GET /portfolio/nav`, so the two endpoints are guaranteed consistent
 * within a request.
 *
 * All numeric values are decimal strings with at most 20 decimal places.
 * Display formatting (compact notation, percent suffixes, etc.) is the
 * frontend's responsibility — never pre-format on the server.
 */
export class OpenPositionResponseDto extends PositionResponseDto {
  @ApiProperty({
    description:
      'Human-readable asset name shown under the symbol (e.g. "Apple Inc", "Bitcoin"). Resolved from the asset master (StockAsset / CryptoAsset). Null when unknown / not yet fetched — never an empty string.',
    example: 'Apple Inc',
    nullable: true,
  })
  assetName: string | null;

  @ApiProperty({
    description: 'Net signed quantity across all BUY/SELL transactions.',
    type: String,
    example: '100',
  })
  quantity: string;

  @ApiProperty({
    description:
      'Latest market price from Redis cache. Null when price is unavailable (e.g. Redis miss for a freshly-added ticker).',
    type: String,
    example: '189.45',
    nullable: true,
  })
  currentPrice: string | null;

  @ApiProperty({
    description:
      'Absolute live price change in the position currency, as a decimal string. STOCK = vs previous close; CRYPTO = always null (no absolute change from the provider). Null when unavailable — never fabricated as 0.',
    type: String,
    example: '1.75',
    nullable: true,
  })
  change: string | null;

  @ApiProperty({
    description:
      'Live change as a decimal-string FRACTION (0.0095 = 0.95%), not a display percent. STOCK = vs previous close, CRYPTO = trailing-24h. Null when unavailable — never 0.',
    type: String,
    example: '0.0095',
    nullable: true,
  })
  changePercent: string | null;

  @ApiProperty({
    description:
      'Average entry price (cost basis) in the position currency. Zero for fully-closed positions.',
    type: String,
    example: '152.30',
  })
  avgEntry: string;

  @ApiProperty({
    description:
      "Price of the position's earliest BUY/SELL transaction (used for sizeR computation). Null when no trades exist yet.",
    type: String,
    example: '150.00',
    nullable: true,
  })
  initialEntry: string | null;

  @ApiProperty({
    description:
      'Current market value (quantity × currentPrice) in the position currency. Null when currentPrice is null — mark-to-market is unknowable without a price, never fabricated as 0.',
    type: String,
    example: '18945.00',
    nullable: true,
  })
  marketValue: string | null;

  @ApiProperty({
    description:
      'Market value converted to the user’s base currency via FX. Null when currentPrice is null.',
    type: String,
    example: '18945.00',
    nullable: true,
  })
  marketValueInBase: string | null;

  @ApiProperty({
    description:
      'Total P&L (realised + unrealised) in the position currency. Null when currentPrice is null (the unrealised leg is unknowable).',
    type: String,
    example: '3715.00',
    nullable: true,
  })
  totalPnl: string | null;

  @ApiProperty({
    description:
      'Unrealised P&L in the position currency. Null when currentPrice is null.',
    type: String,
    example: '3715.00',
    nullable: true,
  })
  unrealisedPnl: string | null;

  @ApiProperty({
    description: 'Realised P&L from closed portions in the position currency.',
    type: String,
    example: '0',
  })
  realisedPnl: string;

  @ApiProperty({
    description:
      'Journaled income = Σ of DIVIDEND + OTHERS transaction amounts in the position currency (signed). This is the income component already inside realisedPnl, surfaced separately so the client can render the position’s own return as a TOTAL return (price + income), apples-to-apples with the total-return benchmark. A genuine "0" (not a gap) when the position has no income transactions.',
    type: String,
    example: '12.50',
  })
  journaledIncome: string;

  @ApiProperty({
    description:
      'Lifetime invested cost basis = lifetimeAvgEntryPrice × |openedQuantity| in the position currency — the correct denominator for the income yield, because journaledIncome is LIFETIME income (across all shares ever held), not just the current open lot. The client computes the income contribution as journaledIncome ÷ lifetimeCostBasis so it stays correctly scaled after a partial sell-down. Null until the opening-leg aggregates exist (pre-backfill row); the client then omits the income term rather than fabricating a denominator.',
    type: String,
    nullable: true,
    example: '15000',
  })
  lifetimeCostBasis: string | null;

  @ApiProperty({
    description:
      'marketValueInBase / NAV × 100. Returned as a percent value (e.g. "12.34" means 12.34%). Zero when NAV ≤ 0. Null while ANY open position in the portfolio is missing a current price — the NAV denominator is unknowable, so a partial-NAV figure is never served (on any row).',
    type: String,
    example: '12.34',
    nullable: true,
  })
  percentOfNav: string | null;

  @ApiProperty({
    description:
      'Position size expressed in R units (computed from initial entry, initial stop loss, quantity, FX, and the NAV-derived R value). Null when any required input is missing, and on every row while any open position is missing a current price (the NAV-derived R value is unknowable).',
    type: String,
    example: '1.25',
    nullable: true,
  })
  positionSizeInR: string | null;

  @ApiProperty({
    description:
      'Current open risk in R units (uses currentStopLoss). Null when any required input is missing, and on every row while any open position is missing a current price (the NAV-derived R value is unknowable).',
    type: String,
    example: '0.85',
    nullable: true,
  })
  riskInR: string | null;

  @ApiProperty({
    description:
      'True when net quantity is non-zero (long OR short). False when fully closed.',
    example: true,
  })
  isOpen: boolean;

  @ApiProperty({
    description:
      'Most recent transaction date for this position (ISO 8601). Null when the position has no live transactions yet. The list is server-sorted by this field descending, nulls last.',
    example: '2024-08-10T15:45:00.000Z',
    nullable: true,
  })
  lastTransactionDate: string | null;

  @ApiProperty({
    description:
      "Entry-day benchmark close adjusted onto the window-end TOTAL-RETURN basis (decimal string): split-adjusted AND lowered by the window's cumulative dividend-reinvestment factor (ADR-47), so `(benchmarkPriceAtWindowEnd − benchmarkPriceAtEntry)/benchmarkPriceAtEntry` is a total return (price + reinvested dividends), apples-to-apples with the total-return chart benchmark lines. A synthetic adjusted basis, NOT a raw quoted price (the stored close stays immutable). Nearest-prior close base — a weekend / holiday entry resolves to the most recent available close. Null when no benchmark is set OR the benchmark series does not reach back to the entry date.",
    type: String,
    example: '450.12',
    nullable: true,
  })
  benchmarkPriceAtEntry: string | null;

  @ApiProperty({
    description:
      'Benchmark close price at the window end (decimal string). For open positions the window end is "now" — the latest daily close from the benchmark price-history table, which lags live by up to one trading day. The frontend computes the position-vs-benchmark % return from this and `benchmarkPriceAtEntry`; both prices share a currency, so the resulting % is currency-agnostic.',
    type: String,
    example: '478.20',
    nullable: true,
  })
  benchmarkPriceAtWindowEnd: string | null;
}
