import { Position } from '@prisma/client';
import { serializeDecimal } from '../../common/decimal';
import { ClosedPositionResponseDto } from '../../positions/dto/closed-position.dto';

/**
 * Map a raw Prisma Position row (closed-state expected) to the lean closed-
 * position response shape. No live data — reads denormalized columns only.
 */
export function toClosedPositionDto(p: Position): ClosedPositionResponseDto {
  return {
    id: p.id,
    portfolioId: p.portfolioId,
    ticker: p.ticker,
    assetType: p.assetType,
    exchange: p.exchange,
    currency: p.currency,
    entryDate: p.entryDate.toISOString(),
    exitDate: p.exitDate?.toISOString() ?? null,
    lastTransactionDate: p.lastTransactionDate?.toISOString() ?? null,
    realisedPnl: serializeDecimal(p.realisedPnl),
    tags: p.tags,
    remarks: p.remarks,
    createdAt: p.createdAt.toISOString(),
  };
}
