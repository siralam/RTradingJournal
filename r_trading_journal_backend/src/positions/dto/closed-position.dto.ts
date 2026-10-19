import { ApiProperty } from '@nestjs/swagger';
import { PositionResponseDto } from './position-response.dto';

/**
 * Closed position — lean aggregate shape returned by `GET /positions/closed`.
 *
 * Inherits the immutable position metadata fields from `PositionResponseDto`
 * (id / portfolioId / ticker / currency / entryDate / exitDate / stops /
 * etc.) so the frontend can reuse the existing detail / edit / delete dialogs
 * by id without a follow-up `GET /positions/:id` call.
 *
 * Drops the live-data fields that don't apply to closed positions:
 * currentPrice, marketValue / marketValueInBase, unrealisedPnl, percentOfNav,
 * positionSizeInR, riskInR, isOpen, quantity, avgEntry, initialEntry,
 * averageEntryPrice (always 0 once fully closed). Adds `lastTransactionDate`
 * and `realisedPnl` from the denormalized columns. Reads come straight from
 * the Position table; no Redis, no FX, no calc layer.
 */
export class ClosedPositionResponseDto extends PositionResponseDto {
  @ApiProperty({
    description:
      'Human-readable asset name shown under the symbol (e.g. "Apple Inc", "Bitcoin"). Resolved from the asset master (StockAsset / CryptoAsset). Null when unknown / not yet fetched — never an empty string.',
    example: 'Apple Inc',
    nullable: true,
  })
  assetName: string | null;

  @ApiProperty({
    description: 'Most recent transaction date for this position (ISO 8601).',
    example: '2024-08-10T15:45:00.000Z',
    nullable: true,
  })
  lastTransactionDate: string | null;

  @ApiProperty({
    description: 'Realised P&L in the position currency.',
    type: String,
    example: '372.55',
  })
  realisedPnl: string;

  @ApiProperty({
    description:
      "CURRENTLY ALWAYS NULL: the closed read path does not populate benchmark prices (the redesigned closed view dropped that column), so this field is not wired today. The shape is retained for parity with the open DTO and a possible future wiring. If/when populated it would be the entry-day benchmark close adjusted onto the window-end TOTAL-RETURN basis (split-adjusted AND lowered by the window's dividend-reinvestment factor, ADR-47), a synthetic adjusted basis (decimal string), not a raw quoted price.",
    type: String,
    example: '450.12',
    nullable: true,
  })
  benchmarkPriceAtEntry: string | null;

  @ApiProperty({
    description:
      "CURRENTLY ALWAYS NULL (see `benchmarkPriceAtEntry`): the closed read path does not populate benchmark prices. If/when wired it would be the nearest-prior benchmark close on the position's `lastTransactionDate`.",
    type: String,
    example: '478.20',
    nullable: true,
  })
  benchmarkPriceAtWindowEnd: string | null;

  @ApiProperty({
    description:
      'Lifetime volume-weighted average price of the OPENING trades, in the position currency (decimal string, fees excluded). Null until the position has an opening leg.',
    type: String,
    example: '419.99',
    nullable: true,
  })
  avgEntryPrice: string | null;

  @ApiProperty({
    description:
      'Lifetime volume-weighted average price of the CLOSING trades, in the position currency (decimal string, fees excluded). Null until the position has a closing leg.',
    type: String,
    example: '435.79',
    nullable: true,
  })
  avgExitPrice: string | null;

  @ApiProperty({
    description:
      'Signed total opened quantity (decimal string): magnitude = cost-basis shares, sign = first opening direction (+ long, − short). Null when nothing has been opened. The client derives Return % = realisedPnl ÷ (avgEntryPrice × |openedQuantity|).',
    type: String,
    example: '36',
    nullable: true,
  })
  openedQuantity: string | null;
}
