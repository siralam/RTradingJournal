import * as kv from './kv_store.tsx'

const CACHE_DURATION = 60000 // 1 minute in milliseconds
const ALPHA_VANTAGE_API_KEY = Deno.env.get('ALPHA_VANTAGE_API_KEY')

interface CachedPrice {
  price: number
  timestamp: number
}

interface AlphaVantageQuote {
  'Global Quote': {
    '05. price': string
    '08. previous close': string
  }
}

interface AlphaVantageCrypto {
  'Realtime Currency Exchange Rate': {
    '5. Exchange Rate': string
    '8. Bid Price': string
    '9. Ask Price': string
  }
}

interface AlphaVantageTimeSeries {
  'Time Series (Daily)': {
    [date: string]: {
      '4. close': string
    }
  }
}

export async function getCurrentPrice(ticker: string, assetType: 'STOCK' | 'CRYPTO'): Promise<number> {
  if (!ALPHA_VANTAGE_API_KEY) {
    throw new Error('Alpha Vantage API key not configured')
  }

  const cacheKey = `market_price_${ticker}_${assetType}`
  
  // Check cache first
  try {
    const cached = await kv.get<CachedPrice>(cacheKey)
    if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
      console.log(`Cache hit for ${ticker}`)
      return cached.price
    }
  } catch (error) {
    console.log(`Cache miss or error for ${ticker}:`, error)
  }

  // Fetch from Alpha Vantage
  let price: number = 0
  
  try {
    if (assetType === 'CRYPTO') {
      // For crypto, use CURRENCY_EXCHANGE_RATE
      // Format: from_currency=BTC&to_currency=USD
      const response = await fetch(
        `https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=${ticker}&to_currency=USD&apikey=${ALPHA_VANTAGE_API_KEY}`
      )
      
      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`)
      }
      
      const data: AlphaVantageCrypto = await response.json()
      
      if (data['Realtime Currency Exchange Rate']) {
        price = parseFloat(data['Realtime Currency Exchange Rate']['5. Exchange Rate'])
      } else {
        throw new Error(`Invalid response for crypto ${ticker}`)
      }
    } else {
      // For stocks, use GLOBAL_QUOTE
      const response = await fetch(
        `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${ticker}&apikey=${ALPHA_VANTAGE_API_KEY}`
      )
      
      if (!response.ok) {
        throw new Error(`Alpha Vantage API error: ${response.status}`)
      }
      
      const data: AlphaVantageQuote = await response.json()
      
      if (data['Global Quote'] && data['Global Quote']['05. price']) {
        price = parseFloat(data['Global Quote']['05. price'])
      } else {
        throw new Error(`Invalid response for stock ${ticker}`)
      }
    }

    if (price > 0) {
      // Cache the result
      await kv.set(cacheKey, { price, timestamp: Date.now() })
      console.log(`Fetched and cached price for ${ticker}: ${price}`)
      return price
    }
    
    throw new Error(`Invalid price for ${ticker}`)
  } catch (error) {
    console.error(`Error fetching price for ${ticker}:`, error)
    throw error
  }
}

export async function getBatchPrices(
  tickers: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }>
): Promise<Record<string, number>> {
  const prices: Record<string, number> = {}
  
  // Alpha Vantage has rate limits (5 API calls per minute for free tier)
  // So we'll fetch sequentially with a small delay
  for (const { ticker, assetType } of tickers) {
    try {
      const price = await getCurrentPrice(ticker, assetType)
      prices[ticker] = price
      // Add a small delay to avoid rate limiting (250ms between calls)
      await new Promise(resolve => setTimeout(resolve, 250))
    } catch (error) {
      console.error(`Failed to fetch price for ${ticker}:`, error)
      prices[ticker] = 0
    }
  }
  
  return prices
}

export async function getBenchmarkData(
  symbol: string,
  startDate: Date,
  endDate: Date
): Promise<Array<{ date: string; value: number }>> {
  if (!ALPHA_VANTAGE_API_KEY) {
    throw new Error('Alpha Vantage API key not configured')
  }

  const cacheKey = `market_benchmark_${symbol}_${startDate.toISOString().split('T')[0]}_${endDate.toISOString().split('T')[0]}`
  
  // Check cache (benchmark data can be cached longer - 1 hour)
  try {
    const cached = await kv.get<Array<{ date: string; value: number }>>(cacheKey)
    if (cached) {
      console.log(`Cache hit for benchmark ${symbol}`)
      return cached
    }
  } catch (error) {
    console.log(`Cache miss for benchmark ${symbol}:`, error)
  }

  try {
    // Use TIME_SERIES_DAILY for historical data
    const response = await fetch(
      `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${symbol}&outputsize=full&apikey=${ALPHA_VANTAGE_API_KEY}`
    )
    
    if (!response.ok) {
      throw new Error(`Alpha Vantage API error: ${response.status}`)
    }
    
    const data: AlphaVantageTimeSeries = await response.json()
    
    if (!data['Time Series (Daily)']) {
      throw new Error(`Invalid response for benchmark ${symbol}`)
    }

    const timeSeries = data['Time Series (Daily)']
    const startTime = startDate.getTime()
    const endTime = endDate.getTime()
    
    const result: Array<{ date: string; value: number }> = []
    
    for (const [date, values] of Object.entries(timeSeries)) {
      const dateTime = new Date(date).getTime()
      if (dateTime >= startTime && dateTime <= endTime) {
        result.push({
          date,
          value: parseFloat(values['4. close'])
        })
      }
    }
    
    // Sort by date ascending
    result.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
    
    // Cache for 1 hour
    await kv.set(cacheKey, result)
    console.log(`Fetched and cached benchmark data for ${symbol}`)
    
    return result
  } catch (error) {
    console.error(`Error fetching benchmark data for ${symbol}:`, error)
    return []
  }
}
