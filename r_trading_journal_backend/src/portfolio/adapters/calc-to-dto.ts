import { serializeDecimal } from '../../common/decimal';
import { OpenPositionResponseDto } from '../../positions/dto/open-position.dto';
import { CalcPosition } from '../calculators/types';

/**
 * Map an enriched CalcPosition into the JSON-serializable response DTO.
 *
 * All numeric values are serialized as decimal strings with at most 20
 * decimal places (HALF_UP rounding). Display formatting is the frontend's
 * responsibility.
 */
export function toEnrichedPositionDto(
  p: CalcPosition,
  portfolioId: string,
): OpenPositionResponseDto {
  return {
    // Core position fields (parity with PositionResponseDto).
    id: p.id,
    portfolioId,
    ticker: p.ticker,
    assetType: p.assetType,
    exchange: p.exchange,
    currency: p.currency,
    entryDate: p.entryDate,
    exitDate: p.exitDate,
    initialStopLoss: serializeDecimal(p.initialStopLoss),
    currentStopLoss: serializeDecimal(p.currentStopLoss),
    tags: p.tags,
    remarks: p.remarks,
    cryptoAssetId: p.cryptoAssetId,
    exchangeId: p.exchangeId,
    canonicalSymbol: p.canonicalSymbol,
    customName: p.customName,
    manualPrice: serializeDecimal(p.manualPrice),
    manualPriceUpdatedAt: p.manualPriceUpdatedAt,
    assetName: p.assetName,
    benchmark: p.benchmark,
    targetNavPercent: serializeDecimal(p.targetNavPercent),
    createdAt: p.createdAt,

    // Enriched fields.
    quantity: serializeDecimal(p.quantity),
    currentPrice: serializeDecimal(p.currentPrice),
    // Live change figures (decimal strings; changePercent is a fraction,
    // 0.0095 = 0.95%). Null when unavailable — never 0. Same contract as
    // POST /market/batch.
    change: serializeDecimal(p.priceChange),
    changePercent: serializeDecimal(p.priceChangePercent),
    avgEntry: serializeDecimal(p.avgEntry),
    initialEntry: serializeDecimal(p.initialEntry),
    marketValue: serializeDecimal(p.marketValue),
    marketValueInBase: serializeDecimal(p.marketValueInBase),
    totalPnl: serializeDecimal(p.totalPnl),
    unrealisedPnl: serializeDecimal(p.unrealisedPnl),
    realisedPnl: serializeDecimal(p.realisedPnl),
    journaledIncome: serializeDecimal(p.journaledIncome),
    lifetimeCostBasis: serializeDecimal(p.lifetimeCostBasis),
    percentOfNav: serializeDecimal(p.percentOfNav),
    positionSizeInR: serializeDecimal(p.positionSizeInR),
    riskInR: serializeDecimal(p.riskInR),
    isOpen: p.isOpen,
    lastTransactionDate: p.lastTransactionDate,
    benchmarkPriceAtEntry: serializeDecimal(p.benchmarkPriceAtEntry),
    benchmarkPriceAtWindowEnd: serializeDecimal(p.benchmarkPriceAtWindowEnd),
  };
}
