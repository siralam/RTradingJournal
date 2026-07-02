import { Position } from '@prisma/client';
import { serializeDecimal } from '../../common/decimal';
import { ClosedPositionResponseDto } from '../../positions/dto/closed-position.dto';
import { BenchmarkPrices } from '../benchmark-price.service';

/**
 * Map a raw Prisma Position row (closed-state expected) to the closed-
 * position response shape. No live data — reads denormalized columns only.
 * `assetName` is resolved by the caller from the asset master (null when
 * unknown). `benchmarkPrices`, when provided, supplies the entry / window-end
 * prices for the per-position benchmark comparison; absent → both fields are
 * null.
 */
export function toClosedPositionDto(
  p: Position,
  assetName: string | null,
  benchmarkPrices?: BenchmarkPrices,
): ClosedPositionResponseDto {
  return {
    id: p.id,
    portfolioId: p.portfolioId,
    ticker: p.ticker,
    assetType: p.assetType,
    exchange: p.exchange,
    currency: p.currency,
    entryDate: p.entryDate.toISOString(),
    exitDate: p.exitDate?.toISOString() ?? null,
    initialStopLoss: p.initialStopLoss?.toString() ?? null,
    currentStopLoss: p.currentStopLoss?.toString() ?? null,
    tags: p.tags,
    remarks: p.remarks,
    cryptoAssetId: p.cryptoAssetId,
    exchangeId: p.exchangeId,
    canonicalSymbol: p.canonicalSymbol,
    customName: p.customName,
    manualPrice: serializeDecimal(p.manualPrice),
    manualPriceUpdatedAt: p.manualPriceUpdatedAt?.toISOString() ?? null,
    // Resolved from the asset master by the caller (gap-safe — null when
    // unknown / not yet fetched). For CUSTOM the caller resolves it from the
    // row's own customName.
    assetName,
    benchmark: p.benchmark,
    targetNavPercent: p.targetNavPercent?.toString() ?? null,
    createdAt: p.createdAt.toISOString(),
    lastTransactionDate: p.lastTransactionDate?.toISOString() ?? null,
    realisedPnl: serializeDecimal(p.realisedPnl),
    benchmarkPriceAtEntry: serializeDecimal(benchmarkPrices?.atEntry ?? null),
    benchmarkPriceAtWindowEnd: serializeDecimal(
      benchmarkPrices?.atWindowEnd ?? null,
    ),
    // Lifetime trade aggregates (closed-position Entry/Exit price + Return %).
    // Null (never 0) until the corresponding legs occur.
    avgEntryPrice: serializeDecimal(p.lifetimeAvgEntryPrice),
    avgExitPrice: serializeDecimal(p.lifetimeAvgExitPrice),
    openedQuantity: serializeDecimal(p.openedQuantity),
  };
}
