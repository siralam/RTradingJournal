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
      "Benchmark close price on the position's entry date, in the benchmark's native currency (decimal string). Nearest-prior close. Null when no benchmark is set OR the benchmark series does not reach back to the entry date.",
    type: String,
    example: '450.12',
    nullable: true,
  })
  benchmarkPriceAtEntry: string | null;

  @ApiProperty({
    description:
      "Benchmark close price on the position's `lastTransactionDate` (the day the position closed). Nearest-prior close. Null when no benchmark is set OR the benchmark series does not reach back to the window end.",
    type: String,
    example: '478.20',
    nullable: true,
  })
  benchmarkPriceAtWindowEnd: string | null;
}
