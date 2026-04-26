import { Decimal, ZERO } from '../decimal';
import { Transaction } from '../../types';

export interface PositionAccumulator {
  ticker: string;
  assetType: 'STOCK' | 'CRYPTO';
  quantity: Decimal;
  totalCost: Decimal;
  realisedPnl: Decimal;
}

export interface PnlResult {
  marketValue: Decimal;
  avgEntry: Decimal;
  unrealisedPnl: Decimal;
  totalPnl: Decimal;
  isOpen: boolean;
}

export function emptyAccumulator(
  ticker: string,
  assetType: 'STOCK' | 'CRYPTO',
): PositionAccumulator {
  return {
    ticker,
    assetType,
    quantity: ZERO,
    totalCost: ZERO,
    realisedPnl: ZERO,
  };
}

/**
 * Apply a single BUY or SELL to the accumulator, returning a new accumulator.
 * Non-BUY/SELL transactions and malformed rows are returned unchanged.
 * Caller is responsible for providing transactions in chronological order.
 */
export function applyTransactionToPnl(
  acc: PositionAccumulator,
  txn: Transaction,
): PositionAccumulator {
  if (!txn.quantity || !txn.price) return acc;

  if (txn.type === 'BUY') {
    return {
      ...acc,
      quantity: acc.quantity.plus(txn.quantity),
      totalCost: acc.totalCost
        .plus(txn.quantity.times(txn.price))
        .plus(txn.fees),
    };
  }

  if (txn.type === 'SELL' && acc.quantity.gt(0)) {
    const avgCost = acc.totalCost.div(acc.quantity);
    const saleProceeds = txn.quantity.times(txn.price).minus(txn.fees);
    const costBasis = txn.quantity.times(avgCost);
    return {
      ...acc,
      quantity: acc.quantity.minus(txn.quantity),
      totalCost: acc.totalCost.minus(costBasis),
      realisedPnl: acc.realisedPnl.plus(saleProceeds.minus(costBasis)),
    };
  }

  return acc;
}

/**
 * Derive display-facing pnl metrics from an accumulator + current price.
 * currentPrice=null means "no live price available" — market value/unrealised fall to 0.
 */
export function derivePnl(
  acc: PositionAccumulator,
  currentPrice: Decimal | null,
): PnlResult {
  const priceForMath = currentPrice ?? ZERO;
  const isOpen = acc.quantity.gt(0);
  const marketValue = acc.quantity.times(priceForMath);
  const avgEntry = isOpen ? acc.totalCost.div(acc.quantity) : ZERO;
  const unrealisedPnl = isOpen ? marketValue.minus(acc.totalCost) : ZERO;
  const totalPnl = unrealisedPnl.plus(acc.realisedPnl);
  return { marketValue, avgEntry, unrealisedPnl, totalPnl, isOpen };
}
