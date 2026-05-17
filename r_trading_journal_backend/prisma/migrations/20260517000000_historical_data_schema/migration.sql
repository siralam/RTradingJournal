-- Historical data schema (see ../../HISTORICAL_DATA_DESIGN.md §3).
-- The three *_history tables are converted into TimescaleDB hypertables at the
-- end of this migration. Hypertables require the partitioning column (`date`)
-- to be part of the primary key, which the Prisma models already enforce.

-- Required for create_hypertable() below. No-op if already present (the
-- compose Postgres uses the timescale/timescaledb image).
CREATE EXTENSION IF NOT EXISTS timescaledb;

-- CreateEnum
CREATE TYPE "CorporateActionType" AS ENUM ('SPLIT');

-- CreateEnum
CREATE TYPE "BackfillAssetClass" AS ENUM ('STOCK', 'CRYPTO', 'FX');

-- CreateEnum
CREATE TYPE "BackfillStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'DONE', 'EXHAUSTED');

-- CreateTable
CREATE TABLE "stock_price_history" (
    "ticker" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "close" DECIMAL(65,30) NOT NULL,
    "currency" TEXT NOT NULL,

    CONSTRAINT "stock_price_history_pkey" PRIMARY KEY ("ticker","date")
);

-- CreateTable
CREATE TABLE "crypto_price_history" (
    "cryptoAssetId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "priceUsd" DECIMAL(65,30) NOT NULL,

    CONSTRAINT "crypto_price_history_pkey" PRIMARY KEY ("cryptoAssetId","date")
);

-- CreateTable
CREATE TABLE "fx_rate_history" (
    "quote" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "rate" DECIMAL(65,30) NOT NULL,

    CONSTRAINT "fx_rate_history_pkey" PRIMARY KEY ("quote","date")
);

-- CreateTable
CREATE TABLE "corporate_actions" (
    "id" TEXT NOT NULL,
    "ticker" TEXT NOT NULL,
    "exDate" DATE NOT NULL,
    "type" "CorporateActionType" NOT NULL,
    "ratio" DECIMAL(65,30) NOT NULL,
    "source" TEXT NOT NULL,

    CONSTRAINT "corporate_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backfill_state" (
    "assetClass" "BackfillAssetClass" NOT NULL,
    "key" TEXT NOT NULL,
    "earliestFilled" DATE,
    "latestFilled" DATE,
    "status" "BackfillStatus" NOT NULL DEFAULT 'PENDING',
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "backfill_state_pkey" PRIMARY KEY ("assetClass","key")
);

-- CreateIndex
CREATE INDEX "corporate_actions_ticker_idx" ON "corporate_actions"("ticker");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_actions_ticker_exDate_type_key" ON "corporate_actions"("ticker", "exDate", "type");

-- CreateIndex
CREATE INDEX "backfill_state_status_idx" ON "backfill_state"("status");

-- Convert the time-series tables into TimescaleDB hypertables partitioned on
-- `date`. The tables are empty at migration time so migrate_data is not needed.
SELECT create_hypertable('stock_price_history', 'date', if_not_exists => TRUE);
SELECT create_hypertable('crypto_price_history', 'date', if_not_exists => TRUE);
SELECT create_hypertable('fx_rate_history', 'date', if_not_exists => TRUE);
