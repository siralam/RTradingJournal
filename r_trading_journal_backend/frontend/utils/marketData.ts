import { projectId, publicAnonKey } from './supabase/info'

export async function getCurrentPrice(ticker: string, assetType: 'STOCK' | 'CRYPTO'): Promise<number> {
  try {
    const response = await fetch(
      `https://${projectId}.supabase.co/functions/v1/make-server-81051942/market/price/${ticker}/${assetType}`,
      {
        headers: {
          'Authorization': `Bearer ${publicAnonKey}`
        }
      }
    )
    
    if (!response.ok) {
      throw new Error(`Failed to fetch price for ${ticker}`)
    }
    
    const data = await response.json()
    return data.price
  } catch (error) {
    console.error(`Error fetching price for ${ticker}:`, error)
    throw error
  }
}

export async function getBatchPrices(
  tickers: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }>
): Promise<Record<string, number>> {
  try {
    const response = await fetch(
      `https://${projectId}.supabase.co/functions/v1/make-server-81051942/market/batch`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${publicAnonKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ tickers })
      }
    )
    
    if (!response.ok) {
      throw new Error('Failed to fetch batch prices')
    }
    
    const prices = await response.json()
    return prices
  } catch (error) {
    console.error('Error fetching batch prices:', error)
    return {}
  }
}

export async function getBenchmarkData(
  symbol: string,
  startDate: Date,
  endDate: Date
): Promise<Array<{ date: string; value: number }>> {
  try {
    const response = await fetch(
      `https://${projectId}.supabase.co/functions/v1/make-server-81051942/market/benchmark/${symbol}?startDate=${startDate.toISOString()}&endDate=${endDate.toISOString()}`,
      {
        headers: {
          'Authorization': `Bearer ${publicAnonKey}`
        }
      }
    )
    
    if (!response.ok) {
      throw new Error(`Failed to fetch benchmark data for ${symbol}`)
    }
    
    const data = await response.json()
    return data
  } catch (error) {
    console.error(`Error fetching benchmark data for ${symbol}:`, error)
    return []
  }
}
