import { useQuery } from '@tanstack/react-query'
import { getBatchPrices } from '../utils/marketData'
import { queryKeys } from './queryKeys'

export function useBatchPrices(
  tickers: Array<{ assetType: 'STOCK' | 'CRYPTO'; ticker: string }>,
  enabled = true
) {
  return useQuery({
    queryKey: queryKeys.batchPrices.byTickers(tickers),
    queryFn: () => getBatchPrices(tickers),
    enabled: enabled && tickers.length > 0,
    staleTime: 2 * 60 * 1000,
  })
}
