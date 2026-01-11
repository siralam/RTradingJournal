# Market Data Module Migration Guide

## Overview

This document outlines the migration of Market Data endpoints from Supabase Edge Functions to NestJS backend. The Market Data module is the **final remaining Supabase dependency** in the codebase.

## Current State

### Supabase Implementation

**Location:** `src/supabase/functions/server/marketData.tsx`

**External API:** Alpha Vantage (https://www.alphavantage.co/)

**Endpoints (Original Supabase):**
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/market/price/:ticker/:assetType` | GET | Get current price for a single asset |
| `/market/batch` | POST | Get prices for multiple assets |
| `/market/benchmark/:symbol` | GET | Get historical benchmark data |

**Endpoints (New NestJS - Redesigned):**
| Endpoint | Method | Description |
|----------|--------|-------------|
| `/market/ticker/stock/:ticker` | GET | Get comprehensive stock data (OHLCV, change, etc.) |
| `/market/ticker/crypto/:ticker` | GET | Get comprehensive crypto data (price, bid, ask, etc.) |
| `/market/batch` | POST | Get prices for multiple assets |
| `/market/benchmark/:symbol` | GET | Get historical OHLCV benchmark data |

**Current Caching:**
- Uses Supabase `kv_store` table for caching
- Price cache: 1 minute TTL
- Benchmark cache: Indefinite (until data changes)

**Rate Limiting:**
- Alpha Vantage free tier: 5 API calls per minute
- Batch requests include 250ms delay between calls

### Frontend Usage

**File:** `frontend/utils/marketData.ts`

```typescript
// Current calls to Supabase
getCurrentPrice(ticker, assetType)   // Single price
getBatchPrices(tickers)              // Batch prices
getBenchmarkData(symbol, start, end) // Historical data
```

---

## Migration Plan

### Phase 1: Backend Implementation

#### Step 1.1: Create Market Data Module

```bash
cd backend
nest g module market-data
nest g service market-data
nest g controller market-data
```

#### Step 1.2: Add Environment Variable

Add to `backend/.env`:
```
ALPHA_VANTAGE_API_KEY=your_api_key_here
```

Add to `backend/src/app.module.ts` ConfigModule if not already loading `.env`.

#### Step 1.3: Create DTOs

**File:** `backend/src/market-data/dto/batch-prices.dto.ts`
```typescript
import { IsString, IsArray, ValidateNested, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class TickerRequest {
  @ApiProperty({ example: 'AAPL' })
  @IsString()
  ticker: string;

  @ApiProperty({ enum: ['STOCK', 'CRYPTO'] })
  @IsIn(['STOCK', 'CRYPTO'])
  assetType: 'STOCK' | 'CRYPTO';
}

export class BatchPricesDto {
  @ApiProperty({ type: [TickerRequest] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TickerRequest)
  tickers: TickerRequest[];
}
```

#### Step 1.4: Implement Caching Strategy

**Options:**
1. **In-Memory Cache (Recommended for simplicity)** - Use a simple Map with TTL
2. **MongoDB Cache** - Store in a `MarketCache` collection
3. **Redis** - Best for production but adds complexity

**Recommended: In-Memory Cache**

```typescript
// market-data.service.ts
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

private cache = new Map<string, CacheEntry<any>>();

private getFromCache<T>(key: string): T | null {
  const entry = this.cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    this.cache.delete(key);
    return null;
  }
  return entry.data;
}

private setCache<T>(key: string, data: T, ttlMs: number): void {
  this.cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}
```

#### Step 1.5: Implement Service

**File:** `backend/src/market-data/market-data.service.ts`

```typescript
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private readonly apiKey: string;
  private readonly PRICE_CACHE_TTL = 60000; // 1 minute
  private readonly BENCHMARK_CACHE_TTL = 3600000; // 1 hour
  private cache = new Map<string, { data: any; expiresAt: number }>();

  constructor(private configService: ConfigService) {
    this.apiKey = this.configService.get<string>('ALPHA_VANTAGE_API_KEY');
    if (!this.apiKey) {
      this.logger.warn('ALPHA_VANTAGE_API_KEY not configured');
    }
  }

  async getCurrentPrice(ticker: string, assetType: 'STOCK' | 'CRYPTO'): Promise<number> {
    // Implementation: Check cache, then fetch from Alpha Vantage
  }

  async getBatchPrices(tickers: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }>): Promise<Record<string, number>> {
    // Implementation: Loop through tickers with rate limiting
  }

  async getBenchmarkData(symbol: string, startDate: Date, endDate: Date): Promise<Array<{ date: string; value: number }>> {
    // Implementation: Fetch TIME_SERIES_DAILY from Alpha Vantage
  }
}
```

#### Step 1.6: Implement Controller

**File:** `backend/src/market-data/market-data.controller.ts`

```typescript
import { Controller, Get, Post, Param, Query, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { MarketDataService } from './market-data.service';
import { BatchPricesDto } from './dto/batch-prices.dto';

@ApiTags('market-data')
@Controller('market')
export class MarketDataController {
  constructor(private readonly marketDataService: MarketDataService) {}

  @Get('price/:ticker/:assetType')
  @ApiOperation({ summary: 'Get current price for a ticker' })
  @ApiParam({ name: 'ticker', example: 'AAPL' })
  @ApiParam({ name: 'assetType', enum: ['STOCK', 'CRYPTO'] })
  async getCurrentPrice(
    @Param('ticker') ticker: string,
    @Param('assetType') assetType: 'STOCK' | 'CRYPTO',
  ) {
    const price = await this.marketDataService.getCurrentPrice(ticker, assetType);
    return { ticker, price };
  }

  @Post('batch')
  @ApiOperation({ summary: 'Get prices for multiple tickers' })
  async getBatchPrices(@Body() dto: BatchPricesDto) {
    return this.marketDataService.getBatchPrices(dto.tickers);
  }

  @Get('benchmark/:symbol')
  @ApiOperation({ summary: 'Get historical benchmark data' })
  @ApiParam({ name: 'symbol', example: 'SPY' })
  @ApiQuery({ name: 'startDate', required: true })
  @ApiQuery({ name: 'endDate', required: true })
  async getBenchmarkData(
    @Param('symbol') symbol: string,
    @Query('startDate') startDate: string,
    @Query('endDate') endDate: string,
  ) {
    return this.marketDataService.getBenchmarkData(
      symbol,
      new Date(startDate),
      new Date(endDate),
    );
  }
}
```

#### Step 1.7: Register Module

Update `backend/src/app.module.ts` to import `MarketDataModule`.

---

### Phase 2: Testing Backend

#### Step 2.1: Manual Testing with Swagger

1. Start backend: `npm run start:dev`
2. Open Swagger: http://localhost:3001/api
3. Test each endpoint:
   - GET `/market/price/AAPL/STOCK`
   - GET `/market/price/BTC/CRYPTO`
   - POST `/market/batch` with body: `{ "tickers": [{ "ticker": "AAPL", "assetType": "STOCK" }] }`
   - GET `/market/benchmark/SPY?startDate=2025-01-01&endDate=2025-12-31`

#### Step 2.2: Create Test Script

```bash
#!/bin/bash
# test-market-data.sh

API_BASE="http://localhost:3001"

echo "Testing single stock price..."
curl -s "$API_BASE/market/price/AAPL/STOCK" | jq

echo "Testing crypto price..."
curl -s "$API_BASE/market/price/BTC/CRYPTO" | jq

echo "Testing batch prices..."
curl -s -X POST "$API_BASE/market/batch" \
  -H "Content-Type: application/json" \
  -d '{"tickers":[{"ticker":"AAPL","assetType":"STOCK"},{"ticker":"MSFT","assetType":"STOCK"}]}' | jq

echo "Testing benchmark data..."
curl -s "$API_BASE/market/benchmark/SPY?startDate=2025-01-01&endDate=2025-06-01" | jq
```

---

### Phase 3: Frontend Migration

#### Step 3.1: Update marketData.ts

**File:** `frontend/utils/marketData.ts`

```typescript
// Before
import { projectId, publicAnonKey } from './supabase/info'
const baseUrl = `https://${projectId}.supabase.co/functions/v1/make-server-81051942`

// After
const NESTJS_API_BASE = 'http://localhost:3001'

export async function getCurrentPrice(ticker: string, assetType: 'STOCK' | 'CRYPTO'): Promise<number> {
  const response = await fetch(`${NESTJS_API_BASE}/market/price/${ticker}/${assetType}`)
  if (!response.ok) throw new Error(`Failed to fetch price for ${ticker}`)
  const data = await response.json()
  return data.price
}

export async function getBatchPrices(
  tickers: Array<{ ticker: string; assetType: 'STOCK' | 'CRYPTO' }>
): Promise<Record<string, number>> {
  const response = await fetch(`${NESTJS_API_BASE}/market/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tickers })
  })
  if (!response.ok) throw new Error('Failed to fetch batch prices')
  return response.json()
}

export async function getBenchmarkData(
  symbol: string,
  startDate: Date,
  endDate: Date
): Promise<Array<{ date: string; value: number }>> {
  const response = await fetch(
    `${NESTJS_API_BASE}/market/benchmark/${symbol}?startDate=${startDate.toISOString()}&endDate=${endDate.toISOString()}`
  )
  if (!response.ok) throw new Error(`Failed to fetch benchmark data for ${symbol}`)
  return response.json()
}
```

#### Step 3.2: Remove Supabase Imports

Remove these imports from `frontend/utils/marketData.ts`:
```typescript
// DELETE THIS LINE
import { projectId, publicAnonKey } from './supabase/info'
```

---

### Phase 4: Cleanup

#### Step 4.1: Remove Supabase Files

After confirming everything works:

```bash
# Remove Supabase edge functions
rm -rf src/supabase/

# Remove Supabase client utilities (if no longer needed)
rm -rf frontend/utils/supabase/
```

#### Step 4.2: Remove Supabase Dependencies

**Root `package.json`:**
```json
// Remove these dependencies
"@jsr/supabase__supabase-js": "^2.49.8",
"@supabase/supabase-js": "*",
"hono": "*",  // Only used by Supabase edge functions
```

**Frontend `package.json` (if separate):**
```json
// Remove if exists
"@supabase/supabase-js": "*",
```

#### Step 4.3: Clean vite.config.ts

Remove Supabase-related aliases:
```typescript
// Remove these lines from resolve.alias
'@jsr/supabase__supabase-js@2.49.8': '@jsr/supabase__supabase-js',
'@jsr/supabase__supabase-js@2': '@jsr/supabase__supabase-js',
```

#### Step 4.4: Remove Supabase from api.ts

**File:** `frontend/utils/api.ts`

Remove:
```typescript
// DELETE THESE LINES
import { projectId, publicAnonKey } from './supabase/info'
const SUPABASE_API_BASE = `https://${projectId}.supabase.co/functions/v1/make-server-81051942`

function getHeaders() {
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${accessToken || publicAnonKey}`
  }
}
```

Keep only NestJS-related code.

#### Step 4.5: Update Environment Variables

Remove from any `.env` files:
```
SUPABASE_URL=...
SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
```

Ensure `ALPHA_VANTAGE_API_KEY` is in `backend/.env`.

---

## Decision Points

### Authentication for Market Data Endpoints

**Question:** Should market data endpoints require authentication?

**Options:**
1. **No auth required** - Public endpoints (current Supabase behavior)
   - Pros: Simpler, faster for frontend
   - Cons: Potential abuse, no user tracking

2. **Auth required** - Protected by JwtAuthGuard
   - Pros: Security, rate limiting per user
   - Cons: Requires token for every price request

**Recommendation:** Start with no auth (matches current behavior), add auth later if needed.

### Caching Strategy

**Question:** Where to cache market data?

**Options:**
1. **In-Memory (Map)** - Simple, fast, lost on restart
2. **MongoDB Collection** - Persistent, shared across instances
3. **Redis** - Fast, persistent, production-ready

**Recommendation:** Start with in-memory cache for simplicity. Migrate to Redis for production.

### Rate Limiting

**Question:** How to handle Alpha Vantage rate limits?

**Current:** 250ms delay between batch requests

**NestJS Options:**
1. Keep the sequential approach with delays
2. Use a queue (Bull/BullMQ) for rate-limited requests
3. Implement a token bucket rate limiter

**Recommendation:** Keep sequential approach for now, consider queue for high-traffic scenarios.

---

## Testing Checklist

### Backend Tests
- [ ] GET `/market/price/:ticker/STOCK` returns valid price
- [ ] GET `/market/price/:ticker/CRYPTO` returns valid price
- [ ] POST `/market/batch` returns prices for all tickers
- [ ] GET `/market/benchmark/:symbol` returns historical data
- [ ] Cache works (second request is faster)
- [ ] Error handling for invalid tickers
- [ ] Error handling for missing API key

### Frontend Tests
- [ ] Position list shows current prices
- [ ] Portfolio analytics load benchmark data
- [ ] No console errors related to market data
- [ ] Performance is acceptable (check network tab)

### Integration Tests
- [ ] Full flow: Open app → Positions load with prices
- [ ] Benchmark comparison chart renders correctly

---

## Rollback Plan

If issues occur after migration:

1. **Revert frontend changes** - Point back to Supabase URLs
2. **Keep NestJS market-data module** - Can be used later
3. **Re-enable Supabase edge functions** - No changes needed on Supabase side

---

## Estimated Effort

| Phase | Estimated Time |
|-------|----------------|
| Phase 1: Backend Implementation | 2-3 hours |
| Phase 2: Testing Backend | 1 hour |
| Phase 3: Frontend Migration | 30 minutes |
| Phase 4: Cleanup | 30 minutes |
| **Total** | **4-5 hours** |

---

## Post-Migration: Full Supabase Removal

After this migration is complete, the following can be safely removed:

1. ✅ `src/supabase/` directory
2. ✅ `frontend/utils/supabase/` directory
3. ✅ Supabase packages from `package.json`
4. ✅ Supabase aliases from `vite.config.ts`
5. ✅ Supabase imports from `frontend/utils/api.ts`
6. ✅ All Supabase environment variables

**Result:** 100% Supabase-free codebase! 🎉

