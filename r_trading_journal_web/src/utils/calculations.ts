import { Decimal, ZERO, HUNDRED, formatDecimal } from './decimal'
import { Transaction, Position, PortfolioMetrics, Cashflow } from '../types'

const fxRateOf = (rates: Record<string, number>, currency: string): Decimal =>
  new Decimal(rates[currency] ?? 1)

export function calculatePositions(
  transactions: Transaction[],
  currentPrices: Record<string, number | undefined>,
  positionTags: Record<string, string[]>,
  positionMetadata: Record<string, any>,
  rPercentage: Decimal,
  nav: Decimal,
  fxRates: Record<string, number> = {}
): Position[] {
  const positionMap = new Map<string, {
    ticker: string
    assetType: 'STOCK' | 'CRYPTO'
    units: Decimal
    totalCost: Decimal
    realisedPnl: Decimal
    tags: string[]
  }>()

  const sortedTransactions = [...transactions].sort((a, b) =>
    new Date(a.date).getTime() - new Date(b.date).getTime()
  )

  for (const txn of sortedTransactions) {
    if (txn.type === 'BUY' && txn.ticker && txn.units && txn.price) {
      const key = txn.ticker
      const existing = positionMap.get(key) || {
        ticker: txn.ticker,
        assetType: txn.assetType,
        units: ZERO,
        totalCost: ZERO,
        realisedPnl: ZERO,
        tags: positionTags[txn.ticker] || []
      }

      existing.units = existing.units.plus(txn.units)
      existing.totalCost = existing.totalCost.plus(txn.units.times(txn.price)).plus(txn.fees)
      positionMap.set(key, existing)

    } else if (txn.type === 'SELL' && txn.ticker && txn.units && txn.price) {
      const key = txn.ticker
      const existing = positionMap.get(key)

      if (existing && existing.units.gt(0)) {
        const avgCost = existing.totalCost.div(existing.units)
        const saleProceeds = txn.units.times(txn.price).minus(txn.fees)
        const costBasis = txn.units.times(avgCost)

        existing.realisedPnl = existing.realisedPnl.plus(saleProceeds.minus(costBasis))
        existing.units = existing.units.minus(txn.units)
        existing.totalCost = existing.totalCost.minus(costBasis)

        positionMap.set(key, existing)
      }
    }
  }

  const positions: Position[] = []

  for (const [ticker, data] of positionMap.entries()) {
    const rawPrice = currentPrices[ticker]
    const currentPrice: Decimal | null = rawPrice !== undefined ? new Decimal(rawPrice) : null
    const priceForMath = currentPrice ?? ZERO
    const marketValue = data.units.times(priceForMath)
    const avgEntry = data.units.gt(0) ? data.totalCost.div(data.units) : ZERO
    const unrealisedPnl = data.units.gt(0) ? marketValue.minus(data.totalCost) : ZERO
    const totalPnl = unrealisedPnl.plus(data.realisedPnl)
    const isOpen = data.units.gt(0)

    const metadata = positionMetadata[ticker]
    const currency: string = metadata?.currency || 'USD'
    const fxRate = fxRateOf(fxRates, currency)
    const marketValueInBase = marketValue.times(fxRate)

    // R value is derived from NAV (already in base currency)
    const rValue = nav.times(rPercentage).div(HUNDRED)

    let riskInR: Decimal | null = null
    let positionSizeInR: Decimal | null = null

    const stopLoss: Decimal | null = metadata?.currentStopLoss ?? metadata?.initialStopLoss ?? null
    if (stopLoss && currentPrice && currentPrice.gt(0) && data.units.gt(0)) {
      const totalRisk = currentPrice.minus(stopLoss).abs().times(data.units).times(fxRate)
      riskInR = rValue.gt(0) ? totalRisk.div(rValue) : null
    }

    const initialStopLoss: Decimal | null = metadata?.initialStopLoss ?? null
    if (initialStopLoss && avgEntry.gt(0) && data.units.gt(0)) {
      const totalRisk = avgEntry.minus(initialStopLoss).abs().times(data.units).times(fxRate)
      positionSizeInR = rValue.gt(0) ? totalRisk.div(rValue) : null
    }

    positions.push({
      id: metadata?.id ?? '',
      ticker,
      assetType: data.assetType,
      exchange: metadata?.exchange ?? '',
      entryDate: metadata?.entryDate ?? '',
      exitDate: metadata?.exitDate ?? null,
      initialStopLoss: metadata?.initialStopLoss ?? null,
      currentStopLoss: metadata?.currentStopLoss ?? null,
      remarks: metadata?.remarks ?? '',
      coinGeckoId: metadata?.coinGeckoId ?? null,
      exchangeId: metadata?.exchangeId ?? null,
      finnhubSymbolId: metadata?.finnhubSymbolId ?? null,
      createdAt: metadata?.createdAt ?? '',
      currency,
      units: data.units,
      avgEntry,
      currentPrice,
      marketValue,
      marketValueInBase,
      totalPnl,
      unrealisedPnl,
      realisedPnl: data.realisedPnl,
      percentOfNav: nav.gt(0) ? marketValueInBase.div(nav).times(HUNDRED) : ZERO,
      tags: data.tags,
      riskInR,
      positionSizeInR,
      isOpen
    })
  }

  return positions
}

export function calculatePortfolioMetrics(
  transactions: Transaction[],
  cashflows: Cashflow[],
  positions: Position[],
  fxRates: Record<string, number> = {},
  tickerCurrencies: Record<string, string> = {}
): PortfolioMetrics {
  let cashBalance = ZERO
  let pnlAdjustment = ZERO

  for (const cf of cashflows) {
    const fxRate = fxRateOf(fxRates, cf.currency)
    const amountInBase = cf.amount.times(fxRate)

    if (cf.type === 'DEPOSIT') {
      cashBalance = cashBalance.plus(amountInBase)
    } else if (cf.type === 'WITHDRAWAL') {
      cashBalance = cashBalance.minus(amountInBase)
    } else if (cf.type === 'PROFIT') {
      cashBalance = cashBalance.plus(amountInBase)
      pnlAdjustment = pnlAdjustment.plus(amountInBase)
    } else if (cf.type === 'COST') {
      cashBalance = cashBalance.minus(amountInBase)
      pnlAdjustment = pnlAdjustment.minus(amountInBase)
    }
  }

  for (const txn of transactions) {
    const txnCurrency = tickerCurrencies[txn.ticker] || 'USD'
    const fxRate = fxRateOf(fxRates, txnCurrency)

    if (txn.type === 'DIVIDEND') {
      cashBalance = cashBalance.plus(txn.amount.times(fxRate))
    } else if (txn.type === 'OTHERS') {
      const adj = txn.amount.times(fxRate)
      cashBalance = cashBalance.plus(adj)
      pnlAdjustment = pnlAdjustment.plus(adj)
    } else if (txn.type === 'BUY' && txn.units && txn.price) {
      const cost = txn.units.times(txn.price).plus(txn.fees).times(fxRate)
      cashBalance = cashBalance.minus(cost)
    } else if (txn.type === 'SELL' && txn.units && txn.price) {
      const proceeds = txn.units.times(txn.price).minus(txn.fees).times(fxRate)
      cashBalance = cashBalance.plus(proceeds)
    }
  }

  const marketExposure = positions
    .filter(p => p.isOpen)
    .reduce((sum, p) => sum.plus(p.marketValueInBase), ZERO)

  const nav = cashBalance.plus(marketExposure)

  const totalPnl = positions.reduce((sum, p) => {
    const fxRate = fxRateOf(fxRates, p.currency)
    return sum.plus(p.totalPnl.times(fxRate))
  }, ZERO).plus(pnlAdjustment)

  const twrr = calculateTWRR(cashflows, nav, fxRates)

  return {
    nav,
    totalPnl,
    twrr,
    marketExposure,
    cashBalance,
  }
}

function calculateTWRR(
  cashflows: Cashflow[],
  currentNav: Decimal,
  fxRates: Record<string, number>
): Decimal {
  const deposits = cashflows
    .filter(cf => cf.type === 'DEPOSIT')
    .reduce((sum, cf) => sum.plus(cf.amount.times(fxRateOf(fxRates, cf.currency))), ZERO)

  const withdrawals = cashflows
    .filter(cf => cf.type === 'WITHDRAWAL')
    .reduce((sum, cf) => sum.plus(cf.amount.times(fxRateOf(fxRates, cf.currency))), ZERO)

  const totalInvested = deposits.minus(withdrawals)

  if (totalInvested.isZero()) return ZERO

  return currentNav.minus(totalInvested).div(totalInvested).times(HUNDRED)
}

export function filterTransactionsByDate(
  transactions: Transaction[],
  dateFilter: '1M' | '6M' | 'YTD' | '1Y' | 'ALL'
): Transaction[] {
  if (dateFilter === 'ALL') return transactions

  const now = new Date()
  let startDate: Date

  switch (dateFilter) {
    case '1M':
      startDate = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate()); break
    case '6M':
      startDate = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate()); break
    case 'YTD':
      startDate = new Date(now.getFullYear(), 0, 1); break
    case '1Y':
      startDate = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()); break
    default:
      return transactions
  }

  return transactions.filter(t => new Date(t.date) >= startDate)
}

export function getDateRangeFromFilter(dateFilter: '1M' | '6M' | 'YTD' | '1Y' | 'ALL'): { start: Date; end: Date } {
  const end = new Date()
  let start: Date

  switch (dateFilter) {
    case '1M':
      start = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate()); break
    case '6M':
      start = new Date(end.getFullYear(), end.getMonth() - 6, end.getDate()); break
    case 'YTD':
      start = new Date(end.getFullYear(), 0, 1); break
    case '1Y':
      start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate()); break
    case 'ALL':
    default:
      start = new Date(2020, 0, 1); break
  }

  return { start, end }
}

// Re-export display helpers so existing imports keep working.
export { formatDecimal, formatCurrency, formatPercent } from './decimal'

/**
 * Legacy helper — uses formatDecimal under the hood with the old default (trim trailing zeros, up to 8 dp).
 */
export function formatNumberClean(
  value: Decimal | string | number | null | undefined,
  maxDecimals: number = 8,
): string {
  if (value === null || value === undefined || value === '') return '--'
  const d = value instanceof Decimal ? value : new Decimal(value)
  if (d.isZero()) return '0'
  return formatDecimal(d, { minDp: 0, maxDp: maxDecimals, grouping: false })
}
