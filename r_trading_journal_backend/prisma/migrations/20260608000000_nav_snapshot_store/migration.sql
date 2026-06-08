-- Persistent, date-scoped NAV snapshot store (HISTORICAL_DATA_DESIGN.md §6.5).
-- `nav_snapshot` is a date-scoped memoization of the daily NAV sweep, replacing
-- the Redis version-keyed nav cache; invalidation is a DELETE of rows >= the
-- earliest affected date. `nav_snapshot` is converted to a TimescaleDB
-- hypertable partitioned on `date` (the PK already includes `date`, which
-- hypertables require). `nav_snapshot_meta` is a tiny per-(portfolio,base)
-- watermark table — NOT a hypertable.

-- CreateTable
CREATE TABLE "nav_snapshot" (
    "portfolioId" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "nav" DECIMAL(65,30) NOT NULL,
    "pnl" DECIMAL(65,30) NOT NULL,

    CONSTRAINT "nav_snapshot_pkey" PRIMARY KEY ("portfolioId","baseCurrency","date")
);

-- CreateTable
CREATE TABLE "nav_snapshot_meta" (
    "portfolioId" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "computedThrough" DATE NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nav_snapshot_meta_pkey" PRIMARY KEY ("portfolioId","baseCurrency")
);

-- CreateIndex
CREATE INDEX "nav_snapshot_date_idx" ON "nav_snapshot"("date" DESC);

-- Convert nav_snapshot into a TimescaleDB hypertable partitioned on `date`.
-- The table is empty at migration time so migrate_data is not needed.
SELECT create_hypertable('nav_snapshot', 'date', if_not_exists => TRUE);
