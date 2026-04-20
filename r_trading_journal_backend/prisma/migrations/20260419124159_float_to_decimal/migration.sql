-- Convert monetary / quantity columns from double precision (Float) to numeric (Decimal).
-- Prisma default for `Decimal` on Postgres is decimal(65, 30).

-- UserSettings
ALTER TABLE "UserSettings"
  ALTER COLUMN "rPercentage" SET DATA TYPE DECIMAL(65,30);

-- Position
ALTER TABLE "Position"
  ALTER COLUMN "initialStopLoss" SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "currentStopLoss" SET DATA TYPE DECIMAL(65,30);

-- Transaction
ALTER TABLE "Transaction"
  ALTER COLUMN "units"  SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "price"  SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "fees"   SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- cashflows
ALTER TABLE "cashflows"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- recurring_cashflows
ALTER TABLE "recurring_cashflows"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- fx_conversions
ALTER TABLE "fx_conversions"
  ALTER COLUMN "fromAmount"      SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "toAmount"        SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "transactionCost" SET DATA TYPE DECIMAL(65,30);

-- recurring_fx_conversions
ALTER TABLE "recurring_fx_conversions"
  ALTER COLUMN "fromAmount"      SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "toAmount"        SET DATA TYPE DECIMAL(65,30),
  ALTER COLUMN "transactionCost" SET DATA TYPE DECIMAL(65,30);
