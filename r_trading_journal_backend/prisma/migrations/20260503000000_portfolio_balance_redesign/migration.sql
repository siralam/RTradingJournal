-- Portfolio + Balance redesign.
-- See .agents/specs/portfolio-balance-redesign.md for full design rationale.
--
-- This migration:
--   1. Introduces Portfolio and Balance tables.
--   2. Re-FKs Position/Transaction/Cashflow/FXConversion (and recurring variants)
--      from User → Portfolio.
--   3. Adds denormalized columns to Position (currentQuantity, averageEntryPrice,
--      realisedPnl, lastTransactionDate) maintained by Transaction write hooks.
--   4. Drops currency / rPercentage from UserSettings (moved to Portfolio).
--   5. Wipes positions + transactions (per design agreement) but preserves
--      cashflows, fx-conversions, settings, tags. Cashflows are backfilled
--      into Balance.amount.
--   6. Adds three partial indexes on Position for the new read paths.

-- ============================================================================
-- 0. Pre-flight: refuse to run if any cashflow / fx-conversion / recurring
--    row references a userId that is no longer in "User". Existing FKs
--    already cascade, so this should never fire — but if it does, raising
--    here is far less confusing than failing later at SET NOT NULL.
-- ============================================================================

DO $$
DECLARE
    orphan_count BIGINT;
BEGIN
    SELECT
        (SELECT COUNT(*) FROM "cashflows" WHERE "userId" NOT IN (SELECT "id" FROM "User"))
      + (SELECT COUNT(*) FROM "recurring_cashflows" WHERE "userId" NOT IN (SELECT "id" FROM "User"))
      + (SELECT COUNT(*) FROM "fx_conversions" WHERE "userId" NOT IN (SELECT "id" FROM "User"))
      + (SELECT COUNT(*) FROM "recurring_fx_conversions" WHERE "userId" NOT IN (SELECT "id" FROM "User"))
      INTO orphan_count;
    IF orphan_count > 0 THEN
        RAISE EXCEPTION
          'Migration aborted: % orphan cashflow/fx rows reference a missing user. Clean these up before re-running.',
          orphan_count;
    END IF;
END $$;

-- ============================================================================
-- 1. Wipe positions + transactions (per design agreement)
-- ============================================================================

DELETE FROM "Transaction";
DELETE FROM "Position";

-- ============================================================================
-- 2. Create Portfolio table
-- ============================================================================

CREATE TABLE "Portfolio" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "rPercentage" DECIMAL(65,30) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Portfolio_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Portfolio_userId_idx" ON "Portfolio"("userId");

ALTER TABLE "Portfolio" ADD CONSTRAINT "Portfolio_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- 3. Create Balance table
-- ============================================================================

CREATE TABLE "Balance" (
    "id" TEXT NOT NULL,
    "portfolioId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Balance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Balance_portfolioId_idx" ON "Balance"("portfolioId");
CREATE UNIQUE INDEX "Balance_portfolioId_currency_key" ON "Balance"("portfolioId", "currency");

ALTER TABLE "Balance" ADD CONSTRAINT "Balance_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- 4. Seed default Portfolio per existing user
-- ============================================================================

INSERT INTO "Portfolio" ("id", "userId", "name", "currency", "rPercentage", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    u."id",
    'default',
    COALESCE(s."currency", 'USD'),
    COALESCE(s."rPercentage", 1.0),
    NOW(),
    NOW()
FROM "User" u
LEFT JOIN "UserSettings" s ON s."userId" = u."id";

-- ============================================================================
-- 5. Eager-create Balance rows per portfolio per supported currency
-- ============================================================================

INSERT INTO "Balance" ("id", "portfolioId", "currency", "amount", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    p."id",
    c.currency,
    0,
    NOW(),
    NOW()
FROM "Portfolio" p
CROSS JOIN (VALUES ('AUD'), ('CAD'), ('CHF'), ('EUR'), ('GBP'), ('HKD'), ('JPY'), ('USD')) AS c(currency);

-- ============================================================================
-- 6. Add portfolioId column to dependent tables (nullable for backfill)
-- ============================================================================

ALTER TABLE "Position" ADD COLUMN "portfolioId" TEXT;
ALTER TABLE "Transaction" ADD COLUMN "portfolioId" TEXT;
ALTER TABLE "cashflows" ADD COLUMN "portfolioId" TEXT;
ALTER TABLE "recurring_cashflows" ADD COLUMN "portfolioId" TEXT;
ALTER TABLE "fx_conversions" ADD COLUMN "portfolioId" TEXT;
ALTER TABLE "recurring_fx_conversions" ADD COLUMN "portfolioId" TEXT;

-- Position and Transaction were wiped in step 1, so no backfill needed.
-- Backfill the rest from each user's default portfolio.
UPDATE "cashflows" cf
   SET "portfolioId" = p."id"
  FROM "Portfolio" p
 WHERE p."userId" = cf."userId";

UPDATE "recurring_cashflows" rc
   SET "portfolioId" = p."id"
  FROM "Portfolio" p
 WHERE p."userId" = rc."userId";

UPDATE "fx_conversions" fx
   SET "portfolioId" = p."id"
  FROM "Portfolio" p
 WHERE p."userId" = fx."userId";

UPDATE "recurring_fx_conversions" rfx
   SET "portfolioId" = p."id"
  FROM "Portfolio" p
 WHERE p."userId" = rfx."userId";

-- ============================================================================
-- 7. Drop old userId FK columns + indexes
-- ============================================================================

ALTER TABLE "Position" DROP CONSTRAINT "Position_userId_fkey";
ALTER TABLE "Position" DROP COLUMN "userId";

ALTER TABLE "Transaction" DROP CONSTRAINT "Transaction_userId_fkey";
ALTER TABLE "Transaction" DROP COLUMN "userId";

ALTER TABLE "cashflows" DROP CONSTRAINT "cashflows_userId_fkey";
DROP INDEX "cashflows_userId_idx";
ALTER TABLE "cashflows" DROP COLUMN "userId";

ALTER TABLE "recurring_cashflows" DROP CONSTRAINT "recurring_cashflows_userId_fkey";
DROP INDEX "recurring_cashflows_userId_idx";
ALTER TABLE "recurring_cashflows" DROP COLUMN "userId";

ALTER TABLE "fx_conversions" DROP CONSTRAINT "fx_conversions_userId_fkey";
DROP INDEX "fx_conversions_userId_idx";
ALTER TABLE "fx_conversions" DROP COLUMN "userId";

ALTER TABLE "recurring_fx_conversions" DROP CONSTRAINT "recurring_fx_conversions_userId_fkey";
DROP INDEX "recurring_fx_conversions_userId_idx";
ALTER TABLE "recurring_fx_conversions" DROP COLUMN "userId";

-- ============================================================================
-- 8. Make portfolioId NOT NULL on all six tables
-- ============================================================================

ALTER TABLE "Position" ALTER COLUMN "portfolioId" SET NOT NULL;
ALTER TABLE "Transaction" ALTER COLUMN "portfolioId" SET NOT NULL;
ALTER TABLE "cashflows" ALTER COLUMN "portfolioId" SET NOT NULL;
ALTER TABLE "recurring_cashflows" ALTER COLUMN "portfolioId" SET NOT NULL;
ALTER TABLE "fx_conversions" ALTER COLUMN "portfolioId" SET NOT NULL;
ALTER TABLE "recurring_fx_conversions" ALTER COLUMN "portfolioId" SET NOT NULL;

-- ============================================================================
-- 9. New FK constraints on portfolioId
-- ============================================================================

ALTER TABLE "Position" ADD CONSTRAINT "Position_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "cashflows" ADD CONSTRAINT "cashflows_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recurring_cashflows" ADD CONSTRAINT "recurring_cashflows_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "fx_conversions" ADD CONSTRAINT "fx_conversions_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "recurring_fx_conversions" ADD CONSTRAINT "recurring_fx_conversions_portfolioId_fkey"
    FOREIGN KEY ("portfolioId") REFERENCES "Portfolio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================
-- 10. New non-partial indexes for portfolioId-scoped queries
-- ============================================================================

CREATE INDEX "Position_portfolioId_idx" ON "Position"("portfolioId");
CREATE INDEX "Transaction_portfolioId_idx" ON "Transaction"("portfolioId");
CREATE INDEX "Transaction_positionId_idx" ON "Transaction"("positionId");
CREATE INDEX "cashflows_portfolioId_idx" ON "cashflows"("portfolioId");
CREATE INDEX "recurring_cashflows_portfolioId_idx" ON "recurring_cashflows"("portfolioId");
CREATE INDEX "fx_conversions_portfolioId_idx" ON "fx_conversions"("portfolioId");
CREATE INDEX "recurring_fx_conversions_portfolioId_idx" ON "recurring_fx_conversions"("portfolioId");

-- ============================================================================
-- 11. Add denormalized columns on Position
-- ============================================================================

ALTER TABLE "Position" ADD COLUMN "currentQuantity" DECIMAL(65,30) NOT NULL DEFAULT 0;
ALTER TABLE "Position" ADD COLUMN "averageEntryPrice" DECIMAL(65,30) NOT NULL DEFAULT 0;
ALTER TABLE "Position" ADD COLUMN "realisedPnl" DECIMAL(65,30) NOT NULL DEFAULT 0;
ALTER TABLE "Position" ADD COLUMN "lastTransactionDate" TIMESTAMP(3);

-- ============================================================================
-- 12. Three partial indexes on Position (Prisma can't express these via @@index)
-- ============================================================================

CREATE INDEX "idx_position_open_by_entry"
    ON "Position"("portfolioId", "entryDate" DESC)
 WHERE "currentQuantity" != 0;

CREATE INDEX "idx_position_closed_by_last_txn"
    ON "Position"("portfolioId", "lastTransactionDate" DESC)
 WHERE "currentQuantity" = 0;

CREATE INDEX "idx_position_closed_by_realised_pnl"
    ON "Position"("portfolioId", "realisedPnl" DESC)
 WHERE "currentQuantity" = 0;

-- ============================================================================
-- 13. Drop currency + rPercentage from UserSettings (moved to Portfolio)
-- ============================================================================

ALTER TABLE "UserSettings" DROP COLUMN "currency";
ALTER TABLE "UserSettings" DROP COLUMN "rPercentage";

-- ============================================================================
-- 14. Sanitize cashflow currencies before backfill.
-- The endpoint historically did not validate currency against SUPPORTED_CURRENCIES
-- (a bug — fixed in Step A by adding @IsIn on the cashflow DTOs). Any pre-existing
-- rows with unsupported currencies are coerced to HKD per design call. Same for
-- recurring cashflows so future generated rows land in a supported currency.
-- ============================================================================

UPDATE "cashflows"
   SET "currency" = 'HKD'
 WHERE "currency" NOT IN ('AUD', 'CAD', 'CHF', 'EUR', 'GBP', 'HKD', 'JPY', 'USD');

UPDATE "recurring_cashflows"
   SET "currency" = 'HKD'
 WHERE "currency" NOT IN ('AUD', 'CAD', 'CHF', 'EUR', 'GBP', 'HKD', 'JPY', 'USD');

-- ============================================================================
-- 15. Backfill Balance.amount from existing cashflows.
-- DEPOSIT/PROFIT add to balance; WITHDRAWAL/COST subtract.
-- ============================================================================

UPDATE "Balance" b
   SET "amount" = b."amount" + agg.delta,
       "updatedAt" = NOW()
  FROM (
       SELECT
           cf."portfolioId" AS pid,
           cf."currency" AS curr,
           SUM(
               CASE
                   WHEN cf."type" IN ('DEPOSIT', 'PROFIT') THEN cf."amount"
                   WHEN cf."type" IN ('WITHDRAWAL', 'COST') THEN -cf."amount"
                   ELSE 0
               END
           ) AS delta
         FROM "cashflows" cf
        GROUP BY cf."portfolioId", cf."currency"
       ) agg
 WHERE b."portfolioId" = agg.pid AND b."currency" = agg.curr;
