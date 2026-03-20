import { useState, useMemo } from 'react'
import { DateFilter } from '../types'
import { calculatePositions, calculatePortfolioMetrics, filterTransactionsByDate } from '../utils/calculations'
import { useTransactions } from './useTransactions'
import { usePositionRecords } from './usePositions'
import { useCashflows } from './useCashflows'
import { useFXConversions } from './useFXConversions'
import { useTags } from './useTags'
import { useUserSettings } from './useUserSettings'
import { useBatchPrices } from './useMarketData'

const DEFAULT_SETTINGS = { currency: 'USD', rPercentage: 1.0 }
const EMPTY_METRICS = { nav: 0, totalPnl: 0, twrr: 0, marketExposure: 0, cashBalance: 0 }

export function usePortfolioData(isAuthenticated: boolean) {
  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL')
  const [selectedTagFilter, setSelectedTagFilter] = useState<string[]>([])

  const transactionsQuery = useTransactions(isAuthenticated)
  const positionRecordsQuery = usePositionRecords(isAuthenticated)
  const cashflowsQuery = useCashflows(isAuthenticated)
  const fxConversionsQuery = useFXConversions(isAuthenticated)
  const tagsQuery = useTags(isAuthenticated)
  const settingsQuery = useUserSettings(isAuthenticated)

  const transactions = transactionsQuery.data ?? []
  const positionRecords = positionRecordsQuery.data ?? []
  const cashflows = cashflowsQuery.data ?? []
  const fxConversions = fxConversionsQuery.data ?? []
  const tags = tagsQuery.data ?? []
  const settings = settingsQuery.data ?? DEFAULT_SETTINGS

  const { positionTags, positionMetadata } = useMemo(() => {
    const extractedPositionTags: Record<string, string[]> = {}
    const extractedPositionMetadata: Record<string, any> = {}

    if (positionRecords && Array.isArray(positionRecords)) {
      positionRecords.forEach((pos: any) => {
        extractedPositionTags[pos.ticker] = pos.tags || []
        extractedPositionMetadata[pos.ticker] = {
          initialStopLoss: pos.initialStopLoss,
          currentStopLoss: pos.currentStopLoss,
          exchange: pos.exchange,
          currency: pos.currency,
          entryDateTime: pos.entryDate,
          remarks: pos.remarks
        }
      })
    }

    return { positionTags: extractedPositionTags, positionMetadata: extractedPositionMetadata }
  }, [positionRecords])

  const tickerAssetTypes = useMemo(() => {
    const tickerSet = new Set<string>()
    const result: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }> = []

    transactions.forEach(txn => {
      if (txn.ticker && txn.assetType && !tickerSet.has(txn.ticker)) {
        tickerSet.add(txn.ticker)
        result.push({ ticker: txn.ticker, assetType: txn.assetType })
      }
    })

    return result
  }, [transactions])

  const batchPricesQuery = useBatchPrices(tickerAssetTypes, isAuthenticated)
  const currentPrices = batchPricesQuery.data ?? {}

  const { positions, metrics } = useMemo(() => {
    if (!isAuthenticated || transactions.length === 0) {
      return { positions: [], metrics: EMPTY_METRICS }
    }

    try {
      const filteredTransactions = filterTransactionsByDate(transactions, dateFilter)

      const calculatedPositions = calculatePositions(
        transactions, currentPrices, positionTags, positionMetadata,
        settings.rPercentage, 0
      )

      const calculatedMetrics = calculatePortfolioMetrics(filteredTransactions, cashflows, calculatedPositions)

      const finalPositions = calculatePositions(
        transactions, currentPrices, positionTags, positionMetadata,
        settings.rPercentage, calculatedMetrics.nav
      )

      let filteredPositions = finalPositions
      if (selectedTagFilter.length > 0) {
        filteredPositions = finalPositions.filter(pos =>
          selectedTagFilter.some(tagId => pos.tags.includes(tagId))
        )
      }

      return { positions: filteredPositions, metrics: calculatedMetrics }
    } catch (error) {
      console.error('Error calculating portfolio:', error)
      return { positions: [], metrics: EMPTY_METRICS }
    }
  }, [transactions, cashflows, currentPrices, positionTags, positionMetadata, settings, dateFilter, selectedTagFilter, isAuthenticated])

  const isLoading =
    transactionsQuery.isLoading ||
    positionRecordsQuery.isLoading ||
    cashflowsQuery.isLoading ||
    fxConversionsQuery.isLoading ||
    tagsQuery.isLoading ||
    settingsQuery.isLoading ||
    batchPricesQuery.isLoading

  const toggleTagFilter = (tagId: string) => {
    setSelectedTagFilter(prev =>
      prev.includes(tagId) ? prev.filter(id => id !== tagId) : [...prev, tagId]
    )
  }

  const clearTagFilters = () => setSelectedTagFilter([])

  return {
    transactions,
    positionRecords,
    cashflows,
    fxConversions,
    tags,
    settings,
    positions,
    metrics,
    positionMetadata,
    currentPrices,
    isLoading,
    dateFilter,
    setDateFilter,
    selectedTagFilter,
    toggleTagFilter,
    clearTagFilters,
  }
}
