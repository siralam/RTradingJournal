# R Trading Journal - Backend

NestJS backend API for the R Trading Journal application - a comprehensive trading journal for tracking investment positions, transactions, cashflows, and FX conversions with portfolio analytics.

## Tech Stack

- **Framework:** NestJS 11 + TypeScript + Fastify
- **Database:** PostgreSQL with Prisma ORM
- **Authentication:** JWT with Passport
- **Documentation:** Swagger/OpenAPI
- **External APIs:** Alpha Vantage (market data)

## Features

### Core Entities
- **Positions** - Track open/closed investment positions with entry/exit dates, stop losses, and tags
- **Transactions** - BUY, SELL, DIVIDEND, and OTHER transaction types linked to positions
- **Cashflows** - DEPOSIT, WITHDRAWAL, COST, and PROFIT tracking with recurring support
- **FX Conversions** - Currency conversion records with transaction costs and recurring support
- **Tags** - Custom color-coded tags for organizing and filtering data

### Portfolio Metrics
- NAV (Net Asset Value)
- Total P&L (realized + unrealized)
- TWRR (Time-Weighted Rate of Return)
- Market exposure and cash balance
- R-based risk calculation

### Market Data
- Real-time stock and crypto prices via Alpha Vantage API
- Historical benchmark data (SPY, QQQ) for performance comparison

## Getting Started

### Prerequisites
- Node.js 18+
- PostgreSQL (local or Docker)
- Alpha Vantage API key (optional, for market data)

### Setup

```bash
cd backend
npm install

# Create .env file from example
cp .env.example .env
# Edit .env with your configuration

# Start development server
npm run start:dev
```

### Using Docker for PostgreSQL

```bash
docker run -d -p 5432:5432 --name postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=r_trading_journal \
  postgres:17
```

## API Documentation

Once the server is running, visit `http://localhost:3001/api` for Swagger documentation.

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `DATABASE_URL` | PostgreSQL connection string | Yes |
| `JWT_SECRET` | Secret key for JWT tokens | Yes |
| `JWT_EXPIRATION` | Token expiration (e.g., `7d`) | Yes |
| `PORT` | Server port (default: 3001) | No |
| `ALPHA_VANTAGE_API_KEY` | API key for market data | No |

## API Endpoints

### Authentication
- `POST /auth/login` - User login
- `POST /users/signup` - User registration

### User Settings
- `GET /user/settings` - Get user preferences
- `PUT /user/settings` - Update user preferences

### Positions
- `GET /positions` - List positions (paginated)
- `POST /positions` - Create position
- `PUT /positions/:id` - Update position
- `DELETE /positions/:id` - Delete position
- `POST /positions/bulk-delete` - Bulk delete

### Transactions
- `GET /transactions` - List transactions (paginated)
- `POST /transactions` - Create transaction
- `PUT /transactions/:id` - Update transaction
- `DELETE /transactions/:id` - Delete transaction
- `POST /transactions/bulk-delete` - Bulk delete

### Cashflows
- `GET /cashflows` - List cashflows (paginated)
- `POST /cashflows` - Create cashflow
- `PUT /cashflows/:id` - Update cashflow
- `DELETE /cashflows/:id` - Delete cashflow
- `POST /cashflows/bulk-delete` - Bulk delete

### Recurring Cashflows
- `GET /recurring-cashflows` - List recurring cashflows
- `POST /recurring-cashflows` - Create recurring cashflow
- `PUT /recurring-cashflows/:id` - Update recurring cashflow
- `DELETE /recurring-cashflows/:id` - Delete recurring cashflow
- `POST /recurring-cashflows/regenerate` - Regenerate instances

### FX Conversions
- `GET /fx-conversions` - List FX conversions (paginated)
- `POST /fx-conversions` - Create FX conversion
- `PUT /fx-conversions/:id` - Update FX conversion
- `DELETE /fx-conversions/:id` - Delete FX conversion
- `POST /fx-conversions/bulk-delete` - Bulk delete

### Recurring FX Conversions
- `GET /recurring-fx-conversions` - List recurring FX conversions
- `POST /recurring-fx-conversions` - Create recurring FX conversion
- `PUT /recurring-fx-conversions/:id` - Update recurring FX conversion
- `DELETE /recurring-fx-conversions/:id` - Delete recurring FX conversion
- `POST /recurring-fx-conversions/regenerate` - Regenerate instances

### Tags
- `GET /tags` - List all tags
- `POST /tags` - Create tag
- `PUT /tags/:id` - Update tag
- `DELETE /tags/:id` - Delete tag

### Market Data
- `GET /market/ticker/stock/:ticker` - Get stock data
- `GET /market/ticker/crypto/:ticker` - Get crypto data
- `POST /market/batch` - Get batch prices
- `GET /market/benchmark/:symbol` - Get benchmark historical data

## Scripts

```bash
npm run start:dev    # Development with hot reload
npm run build        # Build for production
npm run start:prod   # Run production build
npm run test         # Run unit tests
npm run test:e2e     # Run e2e tests
```

## Project Structure

```
backend/
├── src/
│   ├── auth/           # Authentication module
│   ├── users/          # User management
│   ├── positions/      # Positions CRUD
│   ├── transactions/   # Transactions CRUD
│   ├── cashflows/      # Cashflows CRUD
│   ├── recurring-cashflows/
│   ├── fx-conversions/
│   ├── recurring-fx-conversions/
│   ├── tags/           # Tags CRUD
│   ├── user-settings/  # User preferences
│   ├── market-data/    # External market data
│   └── prisma/         # Database service
├── prisma/
│   └── schema.prisma   # Database schema
└── test/               # E2E tests
```

## License

MIT
