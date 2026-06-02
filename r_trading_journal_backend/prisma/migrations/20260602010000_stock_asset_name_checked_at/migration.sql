-- Name-backfill retry bookkeeping for stock_assets. `nameCheckedAt` records the
-- last time the backfill sweep attempted a name fetch (success OR miss). The
-- fill query orders pending rows (name IS NULL) by this NULLS FIRST so a symbol
-- Yahoo can't resolve rotates to the back and can't starve never-checked rows.
-- The partial index keeps the steady-state "find pending names" query cheap
-- (the name=null set is ~empty once filled). See DECISIONS.md ADR-27.

-- AlterTable
ALTER TABLE "stock_assets" ADD COLUMN "nameCheckedAt" TIMESTAMP(3);

-- CreateIndex (partial — supports `WHERE name IS NULL ORDER BY "nameCheckedAt"`)
CREATE INDEX "idx_stock_asset_pending_name"
    ON "stock_assets"("nameCheckedAt")
 WHERE "name" IS NULL;
