-- CUSTOM asset type (ADR-51): manually-priced positions with no market-data
-- provider. Adds the enum value + the Position manual-pricing columns.
-- No backfill needed — all three columns are null for every existing row
-- (STOCK/CRYPTO positions never use them).

-- AlterEnum
ALTER TYPE "AssetType" ADD VALUE 'CUSTOM';

-- AlterTable
ALTER TABLE "Position" ADD COLUMN     "customName" TEXT,
ADD COLUMN     "manualPrice" DECIMAL(65,30),
ADD COLUMN     "manualPriceUpdatedAt" TIMESTAMP(3);
