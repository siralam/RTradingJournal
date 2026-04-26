import { useState, useMemo } from 'react';
import { DateFilter, PositionMetadata } from '../types';
import {
  calculatePositions,
  calculatePortfolioMetrics,
  filterTransactionsByDate,
} from '../utils/calculations';
import { Decimal } from '../utils/decimal';
import { useTransactions } from './useTransactions';
import { usePositionRecords } from './usePositions';
import { useCashflows } from './useCashflows';
import { useFXConversions } from './useFXConversions';
import { useTags } from './useTags';
import { useUserSettings } from './useUserSettings';
import { useBatchPrices, useFXRates } from './useMarketData';

const DEFAULT_SETTINGS = {
  currency: 'USD',
  rPercentage: new Decimal('1.0'),
  subscriptionTier: 'FREE' as const,
  preferredLanguage: null as string | null,
};
const ZERO = new Decimal(0);
const EMPTY_METRICS = {
  nav: ZERO,
  totalPnl: ZERO,
  twrr: ZERO,
  marketExposure: ZERO,
  cashBalance: ZERO,
};

export function usePortfolioData(isAuthenticated: boolean) {
  const [dateFilter, setDateFilter] = useState<DateFilter>('ALL');
  const [selectedTagFilter, setSelectedTagFilter] = useState<string[]>([]);

  const transactionsQuery = useTransactions(isAuthenticated);
  const positionRecordsQuery = usePositionRecords(isAuthenticated);
  const cashflowsQuery = useCashflows(isAuthenticated);
  const fxConversionsQuery = useFXConversions(isAuthenticated);
  const tagsQuery = useTags(isAuthenticated);
  const settingsQuery = useUserSettings(isAuthenticated);

  const transactions = transactionsQuery.data ?? [];
  const positionRecords = positionRecordsQuery.data ?? [];
  const cashflows = cashflowsQuery.data ?? [];
  const fxConversions = fxConversionsQuery.data ?? [];
  const tags = tagsQuery.data ?? [];
  const settings = settingsQuery.data ?? DEFAULT_SETTINGS;

  const { positionTags, positionMetadata } = useMemo(() => {
    const extractedPositionTags: Record<string, string[]> = {};
    const extractedPositionMetadata: Record<string, PositionMetadata> = {};

    if (positionRecords && Array.isArray(positionRecords)) {
      positionRecords.forEach((pos) => {
        extractedPositionTags[pos.ticker] = pos.tags || [];
        extractedPositionMetadata[pos.ticker] = {
          id: pos.id,
          initialStopLoss: pos.initialStopLoss,
          currentStopLoss: pos.currentStopLoss,
          exchange: pos.exchange,
          currency: pos.currency,
          entryDateTime: pos.entryDate,
          remarks: pos.remarks,
        };
      });
    }

    return {
      positionTags: extractedPositionTags,
      positionMetadata: extractedPositionMetadata,
    };
  }, [positionRecords]);

  const tickerAssetTypes = useMemo(() => {
    const tickerSet = new Set<string>();
    const result: Array<{
      ticker: string;
      assetType: 'STOCK' | 'CRYPTO';
      coinGeckoId?: string;
    }> = [];

    // Build ticker → coinGeckoId lookup from position records
    const tickerToCoinGeckoId: Record<string, string | null> = {};
    positionRecords.forEach((pos) => {
      tickerToCoinGeckoId[pos.ticker] = pos.coinGeckoId ?? null;
    });

    transactions.forEach((txn) => {
      if (txn.ticker && txn.assetType && !tickerSet.has(txn.ticker)) {
        tickerSet.add(txn.ticker);
        const coinGeckoId = tickerToCoinGeckoId[txn.ticker];
        result.push({
          ticker: txn.ticker,
          assetType: txn.assetType,
          ...(coinGeckoId ? { coinGeckoId } : {}),
        });
      }
    });

    return result;
  }, [transactions, positionRecords]);

  // Ticker → currency map for portfolio metrics calculation
  const tickerCurrencies = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [ticker, meta] of Object.entries(positionMetadata)) {
      map[ticker] = meta.currency || 'USD';
    }
    return map;
  }, [positionMetadata]);

  const batchPricesQuery = useBatchPrices(tickerAssetTypes, isAuthenticated);
  const currentPrices = batchPricesQuery.data ?? {};

  const fxRatesQuery = useFXRates(settings.currency, isAuthenticated);
  const fxRates = fxRatesQuery.data?.rates ?? {};

  // Whether the portfolio has cross-currency data that requires FX conversion
  const needsFXRates = useMemo(() => {
    const baseCurrency = settings.currency;
    const hasCrossCurrencyPosition = Object.values(positionMetadata).some(
      (meta) => meta.currency && meta.currency !== baseCurrency,
    );
    const hasCrossCurrencyCashflow = cashflows.some(
      (cf) => cf.currency !== baseCurrency,
    );
    return hasCrossCurrencyPosition || hasCrossCurrencyCashflow;
  }, [positionMetadata, cashflows, settings.currency]);

  const fxRatesError = fxRatesQuery.isError;

  const { positions, metrics } = useMemo(() => {
    if (!isAuthenticated || transactions.length === 0) {
      return { positions: [], metrics: EMPTY_METRICS };
    }

    try {
      // Calc layer expects transactions sorted by date ascending.
      const sortedTransactions = [...transactions].sort(
        (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
      );
      const filteredTransactions = filterTransactionsByDate(
        sortedTransactions,
        dateFilter,
      );

      // First pass: calculate positions without NAV (to determine market exposure)
      const calculatedPositions = calculatePositions(
        sortedTransactions,
        currentPrices,
        positionTags,
        positionMetadata,
        settings.rPercentage,
        ZERO,
        fxRates,
      );

      // Calculate metrics with FX conversion
      const calculatedMetrics = calculatePortfolioMetrics(
        filteredTransactions,
        cashflows,
        calculatedPositions,
        fxRates,
        tickerCurrencies,
      );

      // Second pass: recalculate positions with correct NAV for %NAV and R metrics
      const finalPositions = calculatePositions(
        sortedTransactions,
        currentPrices,
        positionTags,
        positionMetadata,
        settings.rPercentage,
        calculatedMetrics.nav,
        fxRates,
      );

      let filteredPositions = finalPositions;
      if (selectedTagFilter.length > 0) {
        filteredPositions = finalPositions.filter((pos) =>
          selectedTagFilter.some((tagId) => pos.tags.includes(tagId)),
        );
      }

      return { positions: filteredPositions, metrics: calculatedMetrics };
    } catch (error) {
      console.error('Error calculating portfolio:', error);
      return { positions: [], metrics: EMPTY_METRICS };
    }
  }, [
    transactions,
    cashflows,
    currentPrices,
    positionTags,
    positionMetadata,
    settings,
    dateFilter,
    selectedTagFilter,
    isAuthenticated,
    fxRates,
    tickerCurrencies,
  ]);

  const isLoading =
    transactionsQuery.isLoading ||
    positionRecordsQuery.isLoading ||
    cashflowsQuery.isLoading ||
    fxConversionsQuery.isLoading ||
    tagsQuery.isLoading ||
    settingsQuery.isLoading ||
    batchPricesQuery.isLoading ||
    fxRatesQuery.isLoading;

  const toggleTagFilter = (tagId: string) => {
    setSelectedTagFilter((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId],
    );
  };

  const clearTagFilters = () => setSelectedTagFilter([]);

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
    needsFXRates,
    fxRatesError,
  };
}
