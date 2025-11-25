# Context
This is a project downloaded from Figma Make after prototyping. The prototype contains both frontend code (React) and backend code (Supabase edge functions).
The project should now be split into 2 repositories: Frontend and backend.
This is the backend repository.
Our goal is to migrate our backend from Supabase to using NodeJS tech stack.
The code for frontend is still located under `frontend/` to make reference to, until we migrated all backend codes from Supabase to NodeJs successfully.

# About the app
This is a Trading Journal App (R Portfolio) that helps users track their investment positions, transactions, cashflows, and FX conversions with portfolio analytics.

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

# Tech Stack Goal
NestJS 11 + TypeScript + Fastify + MongoDB (Prisma)  
Architecture: Modular, DI-heavy, class-validator DTOs, ValidationPipe, Passport-JWT, Swagger, Jest, Docker Compose

# Additional notes
- Market data (current prices) is fetched from external API for position valuation