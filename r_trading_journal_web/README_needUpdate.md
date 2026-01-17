# R Trading Journal

A comprehensive Trading Journal application for tracking investment positions, transactions, cashflows, and FX conversions with portfolio analytics.

## Project Structure

This repository contains:
- **`backend/`** - NestJS backend API
- **`frontend/`** - React frontend (to be extracted to separate repository)

## Tech Stack

### Backend
- NestJS 11 + TypeScript + Fastify
- MongoDB with Prisma ORM
- JWT authentication with Passport
- Swagger API documentation

### Frontend
- React 18 + TypeScript
- Vite build tool
- Tailwind CSS + shadcn/ui components
- Recharts for data visualization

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
- MongoDB (local or Docker)
- Alpha Vantage API key (for market data)

### Backend Setup

```bash
cd backend
npm install

# Create .env file with:
# MONGODB_URI=mongodb://localhost:27017/r_trading_journal
# JWT_SECRET=your-secret-key
# ALPHA_VANTAGE_API_KEY=your-api-key
# PORT=3001

npm run start:dev
```

### Frontend Setup

```bash
# From project root
npm install

# Create frontend/.env file (see frontend/.env.example)
npm run dev
```

### Using Docker for MongoDB

```bash
docker run -d -p 27017:27017 --name mongodb mongo:7
```

## API Documentation

Once the backend is running, visit `http://localhost:3001/api` for Swagger documentation.

## Environment Variables

### Backend (`backend/.env`)
| Variable | Description |
|----------|-------------|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | Secret key for JWT tokens |
| `JWT_EXPIRATION` | Token expiration (e.g., `7d`) |
| `ALPHA_VANTAGE_API_KEY` | API key for market data |
| `PORT` | Server port (default: 3001) |

### Frontend (`frontend/.env`)
| Variable | Description |
|----------|-------------|
| `VITE_API_BASE` | Backend API URL (default: `http://localhost:3001`) |

## Migration Status

✅ **COMPLETE** - All endpoints have been migrated from Supabase to NestJS.

See `project_context.md` for detailed API endpoint documentation.
