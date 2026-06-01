-- AlterTable
-- Lifetime trade aggregates for the closed-position view. Nullable: null is
-- meaningful ("no opening/closing legs yet"), never 0. Maintained by the
-- Transaction write hooks; existing rows are populated by a one-off backfill.
ALTER TABLE "Position" ADD COLUMN     "lifetimeAvgEntryPrice" DECIMAL(65,30),
ADD COLUMN     "lifetimeAvgExitPrice" DECIMAL(65,30),
ADD COLUMN     "openedQuantity" DECIMAL(65,30);
