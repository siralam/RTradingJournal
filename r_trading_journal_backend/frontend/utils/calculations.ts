import { Transaction, Position, PortfolioMetrics, Cashflow } from '../types'

export function calculatePositions(
  transactions: Transaction[],
  currentPrices: Record<string, number>,
  positionTags: Record<string, string[]>,
  positionMetadata: Record<string, any>,
  rPercentage: number,
  nav: number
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
    const currentPrice = currentPrices[ticker] || 0
    const marketValue = data.units * currentPrice
    const avgEntry = data.units > 0 ? data.totalCost / data.units : 0
    const unrealisedPnl = data.units > 0 ? marketValue - data.totalCost : 0
    const totalPnl = unrealisedPnl + data.realisedPnl
    const isOpen = data.units > 0
    
    // Calculate risk in R units using current stop loss
    let riskInR: number | null = null
    let positionSizeInR: number | null = null
    const metadata = positionMetadata[ticker]
    const rValue = (nav * rPercentage) / 100
    
    // Calculate current risk using current stop loss (or initial if not set)
    const stopLoss = metadata?.currentStopLoss ?? metadata?.initialStopLoss
    if (stopLoss && currentPrice && currentPrice > 0 && data.units > 0) {
      const riskPerUnit = Math.abs(currentPrice - stopLoss)
      const totalRisk = riskPerUnit * data.units
      riskInR = rValue > 0 ? totalRisk / rValue : null
    }
    
    // Calculate position size in R using initial stop loss
    if (metadata?.initialStopLoss && avgEntry && avgEntry > 0 && data.units > 0) {
      const riskPerUnit = Math.abs(avgEntry - metadata.initialStopLoss)
      const totalRisk = riskPerUnit * data.units
      positionSizeInR = rValue > 0 ? totalRisk / rValue : null
    }
    
    positions.push({
      ticker,
      assetType: data.assetType,
      units: data.units,
      avgEntry,
      currentPrice,
      marketValue,
      totalPnl,
      unrealisedPnl,
      realisedPnl: data.realisedPnl,
      percentOfNav: nav > 0 ? (marketValue / nav) * 100 : 0,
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
  positions: Position[]
): PortfolioMetrics {
  let cashBalance = 0
  let pnlAdjustment = 0
  
  // Calculate cash balance from cashflows
  for (const cf of cashflows) {
    if (cf.type === 'DEPOSIT') {
      cashBalance += cf.amount
    } else if (cf.type === 'WITHDRAWAL') {
      cashBalance -= cf.amount
    } else if (cf.type === 'PROFIT') {
      cashBalance += cf.amount
      pnlAdjustment += cf.amount
    } else if (cf.type === 'COST') {
      cashBalance -= cf.amount
      pnlAdjustment -= cf.amount
    }
  }
  
  // Calculate cash balance from transactions
  for (const txn of transactions) {
    if (txn.type === 'DIVIDEND') {
      cashBalance += txn.amount
    } else if (txn.type === 'OTHERS') {
      cashBalance += txn.amount
      pnlAdjustment += txn.amount
    } else if (txn.type === 'BUY' && txn.units && txn.price !== undefined) {
      cashBalance -= (txn.units * txn.price) + txn.fees
    } else if (txn.type === 'SELL' && txn.units && txn.price !== undefined) {
      cashBalance += (txn.units * txn.price) - txn.fees
    }
  }
  
  const marketExposure = positions
    .filter(p => p.isOpen)
    .reduce((sum, p) => sum + p.marketValue, 0)
  
  const nav = cashBalance + marketExposure
  
  const totalPnl = positions.reduce((sum, p) => sum + p.totalPnl, 0) + pnlAdjustment
  
  // Calculate TWRR (simplified version for MVP)
  const twrr = calculateTWRR(cashflows, positions, nav)
  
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
  positions: Position[],
  currentNav: number
): number {
  // Simplified TWRR calculation
  // For MVP, we'll use a simple money-weighted return approximation
  
  const deposits = cashflows
    .filter(cf => cf.type === 'DEPOSIT')
    .reduce((sum, cf) => sum + cf.amount, 0)
  
  const withdrawals = cashflows
    .filter(cf => cf.type === 'WITHDRAWAL')
    .reduce((sum, cf) => sum + cf.amount, 0)
  
  const totalInvested = deposits - withdrawals
  
  if (totalInvested === 0) return 0
  
  const totalReturn = ((currentNav - totalInvested) / totalInvested) * 100
  
  return totalReturn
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
export function formatNumberClean(value: number, maxDecimals: number = 8): string {
  if (value === 0) return '0'
  
  // Format with up to maxDecimals decimal places
  const formatted = value.toFixed(maxDecimals)
  
  // Remove trailing zeros and unnecessary decimal point
  return formatted.replace(/\.?0+$/, '')
}
