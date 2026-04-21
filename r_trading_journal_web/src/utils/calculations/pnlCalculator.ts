import { Decimal, ZERO } from '../decimal'
import { Transaction } from '../../types'

export interface PositionAccumulator {
  ticker: string
  assetType: 'STOCK' | 'CRYPTO'
  units: Decimal
  totalCost: Decimal
  realisedPnl: Decimal
}

export interface PnlResult {
  marketValue: Decimal
  avgEntry: Decimal
  unrealisedPnl: Decimal
  totalPnl: Decimal
  isOpen: boolean
}

export function emptyAccumulator(
  ticker: string,
  assetType: 'STOCK' | 'CRYPTO'
): PositionAccumulator {
  return {
    ticker,
    assetType,
    units: ZERO,
    totalCost: ZERO,
    realisedPnl: ZERO,
  }
}

/**
 * Apply a single BUY or SELL to the accumulator, returning a new accumulator.
 * Non-BUY/SELL transactions and malformed rows are returned unchanged.
 * Caller is responsible for providing transactions in chronological order.
 */
export function applyTransactionToPnl(
  acc: PositionAccumulator,
  txn: Transaction
): PositionAccumulator {
  if (!txn.units || !txn.price) return acc

  if (txn.type === 'BUY') {
    return {
      ...acc,
      units: acc.units.plus(txn.units),
      totalCost: acc.totalCost.plus(txn.units.times(txn.price)).plus(txn.fees),
    }
  }

  if (txn.type === 'SELL' && acc.units.gt(0)) {
    const avgCost = acc.totalCost.div(acc.units)
    const saleProceeds = txn.units.times(txn.price).minus(txn.fees)
    const costBasis = txn.units.times(avgCost)
    return {
      ...acc,
      units: acc.units.minus(txn.units),
      totalCost: acc.totalCost.minus(costBasis),
      realisedPnl: acc.realisedPnl.plus(saleProceeds.minus(costBasis)),
    }
  }

  return acc
}

/**
 * Derive display-facing pnl metrics from an accumulator + current price.
 * currentPrice=null means "no live price available" — market value/unrealised fall to 0.
 */
export function derivePnl(
  acc: PositionAccumulator,
  currentPrice: Decimal | null
): PnlResult {
  const priceForMath = currentPrice ?? ZERO
  const isOpen = acc.units.gt(0)
  const marketValue = acc.units.times(priceForMath)
  const avgEntry = isOpen ? acc.totalCost.div(acc.units) : ZERO
  const unrealisedPnl = isOpen ? marketValue.minus(acc.totalCost) : ZERO
  const totalPnl = unrealisedPnl.plus(acc.realisedPnl)
  return { marketValue, avgEntry, unrealisedPnl, totalPnl, isOpen }
}
