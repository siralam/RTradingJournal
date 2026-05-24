# Context
This is a Trading Journal backend built with NestJS.

**Migration Status: ✅ COMPLETE** - All endpoints have been migrated from Supabase to NestJS.

The frontend code is located under `frontend/` and will be moved to a separate repository.

# About the app
This is a Trading Journal App (R Trading Journal) that helps users track their investment positions, transactions, cashflows, and FX conversions with portfolio analytics.

## Key features

### Core entities

**Positions**
- Positions are first-class entities stored in the database
- Each position contains:
    - Ticker (symbol)
    - Asset type (STOCK, CRYPTO)
    - Exchange
    - Entry date/time
    - Exit date/time (null when open)
    - Initial stop loss (optional)
    - Current stop loss (optional, can be updated)
    - Tags
    - Remarks
- Positions are NOT calculated from transactions, they should live on their own (because transactions on the same instrument can belong to different positions)
- Supports open/closed position tracking

**Transactions**
- Types: BUY, SELL, DIVIDEND, OTHERS
- Each transaction belongs to a position (by position ID)
- Contains: quantity, price, fees, date/time, tags, remarks
- Supports pagination and bulk operations

**Cashflows**
- Types: DEPOSIT, WITHDRAWAL, COST, PROFIT
- Contains: currency, amount, date/time, remarks, tags
- Supports recurring cashflows with:
    - Frequency: DAILY, WEEKLY, MONTHLY, YEARLY
    - Interval (e.g., every 2 months)
    - End conditions: NEVER, AFTER_COUNT, ON_DATE

**FX Conversions**
- Records currency conversions with transaction costs
- Contains: from currency/amount, to currency/amount, transaction cost, date/time, remarks, tags
- Supports recurring FX conversions with same frequency/interval options as cashflows

**Tags**
- User-defined tags with custom colors
- Can be applied to positions, transactions, cashflows, and FX conversions
- Supports filtering and organization

**Market Data**
- Real-time stock and crypto prices via Alpha Vantage API
- Historical benchmark data (SPY, QQQ) for performance comparison
- In-memory caching with TTL

### Portfolio metrics
- NAV (Net Asset Value)
- Total P&L (realized + unrealized)
- TWRR (Time-Weighted Rate of Return)
- Market exposure and cash balance
- R-based risk calculation (using configurable R percentage setting)
- Position-level metrics: % of NAV, risk in R units, position size in R units

### Analytics & visualization
- Performance comparison against benchmarks (SPY, QQQ)
- Exposure breakdown by tags
- Date filtering (1M, 6M, YTD, 1Y, ALL)
- Tag-based filtering

### User settings
- Base currency selection (USD, EUR, GBP, JPY, CAD, AUD, CHF)
- R percentage configuration (for risk calculations)
- Option to include FX in performance calculations

### Additional features
- Data import (CSV upload or AI-assisted import - planned/placeholder)
- Pagination for large datasets
- Bulk delete operations
- Real-time price fetching for positions

# Tech Stack
- **Backend:** NestJS 11 + TypeScript + Fastify + PostgreSQL (Prisma)
- **Architecture:** Modular, DI-heavy, class-validator DTOs, ValidationPipe, Passport-JWT, Swagger
- **External APIs:** Alpha Vantage (market data)

# API Endpoints

## Authentication
- POST `/auth/login` - User login
- POST `/users/signup` - User registration

## User Settings
- GET/PUT `/user/settings` - User preferences

## Positions
- GET/POST `/positions` - List/create positions
- PUT/DELETE `/positions/:id` - Update/delete position
- POST `/positions/bulk-delete` - Bulk delete

## Transactions
- GET/POST `/transactions` - List/create transactions
- PUT/DELETE `/transactions/:id` - Update/delete transaction
- POST `/transactions/bulk-delete` - Bulk delete

## Cashflows
- GET/POST `/cashflows` - List/create cashflows
- PUT/DELETE `/cashflows/:id` - Update/delete cashflow
- POST `/cashflows/bulk-delete` - Bulk delete

## Recurring Cashflows
- GET/POST `/recurring-cashflows` - List/create
- PUT/DELETE `/recurring-cashflows/:id` - Update/delete
- POST `/recurring-cashflows/regenerate` - Regenerate instances

## FX Conversions
- GET/POST `/fx-conversions` - List/create
- PUT/DELETE `/fx-conversions/:id` - Update/delete
- POST `/fx-conversions/bulk-delete` - Bulk delete

## Recurring FX Conversions
- GET/POST `/recurring-fx-conversions` - List/create
- PUT/DELETE `/recurring-fx-conversions/:id` - Update/delete
- POST `/recurring-fx-conversions/regenerate` - Regenerate instances

## Tags
- GET/POST `/tags` - List/create tags
- PUT/DELETE `/tags/:id` - Update/delete tag

## Market Data
- GET `/market/ticker/stock/:ticker` - Stock data (OHLCV, change)
- GET `/market/ticker/crypto/:ticker` - Crypto data (price, bid, ask)
- POST `/market/batch` - Batch prices
- GET `/market/benchmark/:symbol` - Historical benchmark data
