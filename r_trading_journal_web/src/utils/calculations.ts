import { Transaction, Position, PortfolioMetrics, Cashflow } from '../types'

export function calculatePositions(
  transactions: Transaction[],
  currentPrices: Record<string, number | undefined>,
  positionTags: Record<string, string[]>,
  positionMetadata: Record<string, any>,
  rPercentage: number,
  nav: number,
  fxRates: Record<string, number> = {}
): Position[] {
  const positionMap = new Map<string, {
    ticker: string
    assetType: 'STOCK' | 'CRYPTO'
    units: number
    totalCost: number
    realisedPnl: number
    tags: string[]
  }>()
  
  // Sort transactions by date
  const sortedTransactions = [...transactions].sort((a, b) => 
    new Date(a.date).getTime() - new Date(b.date).getTime()
  )
  
  // Process all buy/sell transactions
  for (const txn of sortedTransactions) {
    if (txn.type === 'BUY' && txn.ticker && txn.units && txn.price !== undefined) {
      const key = txn.ticker
      const existing = positionMap.get(key) || {
        ticker: txn.ticker,
        assetType: txn.assetType!,
        units: 0,
        totalCost: 0,
        realisedPnl: 0,
        tags: positionTags[txn.ticker] || []
      }
      
      existing.units += txn.units
      existing.totalCost += (txn.units * txn.price) + txn.fees
      positionMap.set(key, existing)
      
    } else if (txn.type === 'SELL' && txn.ticker && txn.units && txn.price !== undefined) {
      const key = txn.ticker
      const existing = positionMap.get(key)
      
      if (existing && existing.units > 0) {
        const avgCost = existing.totalCost / existing.units
        const saleProceeds = (txn.units * txn.price) - txn.fees
        const costBasis = txn.units * avgCost
        
        existing.realisedPnl += saleProceeds - costBasis
        existing.units -= txn.units
        existing.totalCost -= costBasis
        
        positionMap.set(key, existing)
      }
    }
  }
  
  // Calculate position metrics
  const positions: Position[] = []
  
  for (const [ticker, data] of positionMap.entries()) {
    const currentPrice: number | null = currentPrices[ticker] ?? null
    const numericPrice = currentPrice ?? 0
    const marketValue = data.units * numericPrice
    const avgEntry = data.units > 0 ? data.totalCost / data.units : 0
    const unrealisedPnl = data.units > 0 ? marketValue - data.totalCost : 0
    const totalPnl = unrealisedPnl + data.realisedPnl
    const isOpen = data.units > 0
    
    const metadata = positionMetadata[ticker]
    const currency: string = metadata?.currency || 'USD'
    const fxRate = fxRates[currency] || 1
    const marketValueInBase = marketValue * fxRate

    // R value is derived from NAV (already in base currency)
    const rValue = (nav * rPercentage) / 100

    let riskInR: number | null = null
    let positionSizeInR: number | null = null
    
    // Convert risk to base currency before dividing by R value
    const stopLoss = metadata?.currentStopLoss ?? metadata?.initialStopLoss
    if (stopLoss && currentPrice && currentPrice > 0 && data.units > 0) {
      const totalRisk = Math.abs(currentPrice - stopLoss) * data.units * fxRate
      riskInR = rValue > 0 ? totalRisk / rValue : null
    }
    
    if (metadata?.initialStopLoss && avgEntry && avgEntry > 0 && data.units > 0) {
      const totalRisk = Math.abs(avgEntry - metadata.initialStopLoss) * data.units * fxRate
      positionSizeInR = rValue > 0 ? totalRisk / rValue : null
    }
    
    positions.push({
      id: metadata?.id ?? '',
      ticker,
      assetType: data.assetType,
      currency,
      units: data.units,
      avgEntry,
      currentPrice,
      marketValue,
      marketValueInBase,
      totalPnl,
      unrealisedPnl,
      realisedPnl: data.realisedPnl,
      percentOfNav: nav > 0 ? (marketValueInBase / nav) * 100 : 0,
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
  let cashBalance = 0
  let pnlAdjustment = 0
  
  // Calculate cash balance from cashflows (converted to base currency)
  for (const cf of cashflows) {
    const fxRate = fxRates[cf.currency] || 1
    const amountInBase = cf.amount * fxRate

    if (cf.type === 'DEPOSIT') {
      cashBalance += amountInBase
    } else if (cf.type === 'WITHDRAWAL') {
      cashBalance -= amountInBase
    } else if (cf.type === 'PROFIT') {
      cashBalance += amountInBase
      pnlAdjustment += amountInBase
    } else if (cf.type === 'COST') {
      cashBalance -= amountInBase
      pnlAdjustment -= amountInBase
    }
  }
  
  // Calculate cash balance from transactions (converted to base currency)
  for (const txn of transactions) {
    const txnCurrency = tickerCurrencies[txn.ticker] || 'USD'
    const fxRate = fxRates[txnCurrency] || 1

    if (txn.type === 'DIVIDEND') {
      cashBalance += txn.amount * fxRate
    } else if (txn.type === 'OTHERS') {
      cashBalance += txn.amount * fxRate
      pnlAdjustment += txn.amount * fxRate
    } else if (txn.type === 'BUY' && txn.units && txn.price !== undefined) {
      cashBalance -= ((txn.units * txn.price) + txn.fees) * fxRate
    } else if (txn.type === 'SELL' && txn.units && txn.price !== undefined) {
      cashBalance += ((txn.units * txn.price) - txn.fees) * fxRate
    }
  }
  
  const marketExposure = positions
    .filter(p => p.isOpen)
    .reduce((sum, p) => sum + p.marketValueInBase, 0)
  
  const nav = cashBalance + marketExposure
  
  // P&L: convert each position's P&L to base currency before summing
  const totalPnl = positions.reduce((sum, p) => {
    const fxRate = fxRates[p.currency] || 1
    return sum + p.totalPnl * fxRate
  }, 0) + pnlAdjustment
  
  const twrr = calculateTWRR(cashflows, nav, fxRates)
  
  return {
    nav,
    totalPnl,
    twrr,
    marketExposure,
    cashBalance
  }
}

function calculateTWRR(
  cashflows: Cashflow[],
  currentNav: number,
  fxRates: Record<string, number>
): number {
  const deposits = cashflows
    .filter(cf => cf.type === 'DEPOSIT')
    .reduce((sum, cf) => sum + cf.amount * (fxRates[cf.currency] || 1), 0)
  
  const withdrawals = cashflows
    .filter(cf => cf.type === 'WITHDRAWAL')
    .reduce((sum, cf) => sum + cf.amount * (fxRates[cf.currency] || 1), 0)
  
  const totalInvested = deposits - withdrawals
  
  if (totalInvested === 0) return 0
  
  return ((currentNav - totalInvested) / totalInvested) * 100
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
      startDate = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate())
      break
    case '6M':
      startDate = new Date(now.getFullYear(), now.getMonth() - 6, now.getDate())
      break
    case 'YTD':
      startDate = new Date(now.getFullYear(), 0, 1)
      break
    case '1Y':
      startDate = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())
      break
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
      start = new Date(end.getFullYear(), end.getMonth() - 1, end.getDate())
      break
    case '6M':
      start = new Date(end.getFullYear(), end.getMonth() - 6, end.getDate())
      break
    case 'YTD':
      start = new Date(end.getFullYear(), 0, 1)
      break
    case '1Y':
      start = new Date(end.getFullYear() - 1, end.getMonth(), end.getDate())
      break
    case 'ALL':
    default:
      start = new Date(2020, 0, 1) // Default to 2020
      break
  }
  
  return { start, end }
}

export function formatCurrency(value: number, currency: string = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value)
}

export function formatPercent(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

/**
 * Format a number removing unnecessary trailing zeros, up to 8 decimal places
 * @param value - The number to format
 * @param maxDecimals - Maximum decimal places to show (default 8)
 * @returns Formatted number string without trailing zeros
 */
export function formatNumberClean(value: number | null | undefined, maxDecimals: number = 8): string {
  if (value === null || value === undefined) return '--'
  if (value === 0) return '0'
  
  // Format with up to maxDecimals decimal places
  const formatted = value.toFixed(maxDecimals)
  
  // Remove trailing zeros and unnecessary decimal point
  return formatted.replace(/\.?0+$/, '')
}
