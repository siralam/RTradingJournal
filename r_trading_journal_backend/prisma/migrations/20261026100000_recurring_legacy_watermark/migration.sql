-- Recurring templates now work out every occurrence from the template itself
-- (src/common/utils/recurrence.ts). Before, each occurrence came from the one
-- before it, so a template could drift (e.g. "monthly on the 31st" stuck on
-- the 28th) and its saved watermark can sit a little off the new, fixed
-- schedule. `legacyWatermark = true` marks those rows: the scheduler maps the
-- watermark onto the fixed schedule ONCE (`snapLegacyWatermark`), then clears
-- the flag, so the switch never makes a second entry for one occurrence.
--
-- Every row that exists now is legacy (DEFAULT true fills them); rows created
-- from now on are not (the default then becomes false). A constant default
-- is a catalog-only change, no table rewrite.
ALTER TABLE "recurring_cashflows" ADD COLUMN "legacyWatermark" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "recurring_cashflows" ALTER COLUMN "legacyWatermark" SET DEFAULT false;

ALTER TABLE "recurring_fx_conversions" ADD COLUMN "legacyWatermark" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "recurring_fx_conversions" ALTER COLUMN "legacyWatermark" SET DEFAULT false;
