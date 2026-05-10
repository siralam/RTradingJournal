-- Convert free-form String columns to Postgres enums for stronger constraints
-- at the DB layer. Previously the "STOCK"/"CRYPTO" etc. constraint only lived
-- in DTO validators; any non-API write path (bulk import, admin script) could
-- silently insert a wrong-cased or invalid value. Enum values match the
-- existing string values exactly, so the USING cast is a straight relabel.

CREATE TYPE "AssetType" AS ENUM ('STOCK', 'CRYPTO');
CREATE TYPE "TransactionType" AS ENUM ('BUY', 'SELL', 'DIVIDEND', 'OTHERS');
CREATE TYPE "CashflowType" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'COST', 'PROFIT');
CREATE TYPE "RecurrenceEndType" AS ENUM ('NEVER', 'AFTER_COUNT', 'ON_DATE');

ALTER TABLE "Position"
    ALTER COLUMN "assetType" TYPE "AssetType" USING "assetType"::"AssetType";

ALTER TABLE "Transaction"
    ALTER COLUMN "type" TYPE "TransactionType" USING "type"::"TransactionType",
    ALTER COLUMN "assetType" TYPE "AssetType" USING "assetType"::"AssetType";

ALTER TABLE "cashflows"
    ALTER COLUMN "type" TYPE "CashflowType" USING "type"::"CashflowType";

ALTER TABLE "recurring_cashflows"
    ALTER COLUMN "type" TYPE "CashflowType" USING "type"::"CashflowType",
    ALTER COLUMN "endType" TYPE "RecurrenceEndType" USING "endType"::"RecurrenceEndType";

ALTER TABLE "recurring_fx_conversions"
    ALTER COLUMN "endType" TYPE "RecurrenceEndType" USING "endType"::"RecurrenceEndType";
