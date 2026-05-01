import { Decimal, HUNDRED, ZERO } from '../decimal';
import { Position, PositionMetadata, Transaction } from '../../types';
import {
  applyTransactionToPnl,
  derivePnl,
  emptyAccumulator,
  PositionAccumulator,
} from './pnlCalculator';
import {
  computePositionSizeInR,
  computeRiskInR,
  computeRValue,
} from './rCalculator';

const fxRateOf = (rates: Record<string, number>, currency: string): Decimal =>
  new Decimal(rates[currency] ?? 1);

function isEarlierEntry(
  candidate: Transaction,
  incumbent: Transaction,
): boolean {
  const dateDiff =
    new Date(candidate.date).getTime() - new Date(incumbent.date).getTime();
  if (dateDiff !== 0) return dateDiff < 0;
  return candidate.createdAt < incumbent.createdAt;
}

export interface BuildPositionsInput {
  /** Transactions sorted by date ascending. Caller's responsibility — this function does not sort. */
  transactions: Transaction[];
  currentPrices: Record<string, number | undefined>;
  positionTags: Record<string, string[]>;
  positionMetadata: Record<string, PositionMetadata>;
  rPercentage: Decimal;
  nav: Decimal;
  fxRates?: Record<string, number>;
}

export function buildPositions({
  transactions,
  currentPrices,
  positionTags,
  positionMetadata,
  rPercentage,
  nav,
  fxRates = {},
}: BuildPositionsInput): Position[] {
  const accumulators = new Map<string, PositionAccumulator>();
  const initialEntries = new Map<string, Transaction>();

  for (const txn of transactions) {
    if (txn.type !== 'BUY' && txn.type !== 'SELL') continue;
    if (!txn.ticker || !txn.quantity || !txn.price) continue;
    const key = txn.ticker;
    const current =
      accumulators.get(key) ?? emptyAccumulator(key, txn.assetType);
    accumulators.set(key, applyTransactionToPnl(current, txn));

    // Pick the position's initial entry: earliest by date, then by createdAt
    // when multiple trades share the earliest datetime.
    const incumbent = initialEntries.get(key);
    if (!incumbent || isEarlierEntry(txn, incumbent)) {
      initialEntries.set(key, txn);
    }
  }

  const rValue = computeRValue(nav, rPercentage);
  const positions: Position[] = [];

  for (const [ticker, acc] of accumulators) {
    const rawPrice = currentPrices[ticker];
    const currentPrice: Decimal | null =
      rawPrice !== undefined ? new Decimal(rawPrice) : null;
    const pnl = derivePnl(acc, currentPrice);

    const metadata = positionMetadata[ticker];
    const currency: string = metadata?.currency || 'USD';
    const fxRate = fxRateOf(fxRates, currency);
    const marketValueInBase = pnl.marketValue.times(fxRate);

    const currentStopLoss: Decimal | null =
      metadata?.currentStopLoss ?? metadata?.initialStopLoss ?? null;
    const initialStopLoss: Decimal | null = metadata?.initialStopLoss ?? null;
    const initialEntry: Decimal | null =
      initialEntries.get(ticker)?.price ?? null;

    const riskInR = computeRiskInR(
      currentPrice,
      currentStopLoss,
      acc.quantity,
      fxRate,
      rValue,
    );
    const positionSizeInR = computePositionSizeInR(
      initialEntry,
      initialStopLoss,
      acc.quantity,
      fxRate,
      rValue,
    );

    positions.push({
      id: metadata?.id ?? '',
      ticker,
      assetType: acc.assetType,
      exchange: metadata?.exchange ?? '',
      entryDate: metadata?.entryDate ?? '',
      exitDate: metadata?.exitDate ?? null,
      initialStopLoss: metadata?.initialStopLoss ?? null,
      currentStopLoss: metadata?.currentStopLoss ?? null,
      remarks: metadata?.remarks ?? '',
      coinGeckoId: metadata?.coinGeckoId ?? null,
      exchangeId: metadata?.exchangeId ?? null,
      canonicalSymbol: metadata?.canonicalSymbol ?? null,
      createdAt: metadata?.createdAt ?? '',
      currency,
      quantity: acc.quantity,
      initialEntry,
      avgEntry: pnl.avgEntry,
      currentPrice,
      marketValue: pnl.marketValue,
      marketValueInBase,
      totalPnl: pnl.totalPnl,
      unrealisedPnl: pnl.unrealisedPnl,
      realisedPnl: acc.realisedPnl,
      percentOfNav: nav.gt(0)
        ? marketValueInBase.div(nav).times(HUNDRED)
        : ZERO,
      tags: positionTags[ticker] ?? [],
      riskInR,
      positionSizeInR,
      isOpen: pnl.isOpen,
    });
  }

  return positions;
}

/**
 * Back-compat alias for the old name. Consumers will migrate to `buildPositions`.
 */
export const calculatePositions = (
  transactions: Transaction[],
  currentPrices: Record<string, number | undefined>,
  positionTags: Record<string, string[]>,
  positionMetadata: Record<string, PositionMetadata>,
  rPercentage: Decimal,
  nav: Decimal,
  fxRates: Record<string, number> = {},
): Position[] =>
  buildPositions({
    transactions,
    currentPrices,
    positionTags,
    positionMetadata,
    rPercentage,
    nav,
    fxRates,
  });
