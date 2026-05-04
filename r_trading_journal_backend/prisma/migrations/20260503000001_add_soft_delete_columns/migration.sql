-- Soft-delete columns. User-initiated deletes set deletedAt = NOW(); other
-- deletes (test fixtures, schema migrations, internal cleanup) still hard-
-- delete. See CLAUDE.md "Soft-delete policy".

ALTER TABLE "Position" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Transaction" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "cashflows" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "recurring_cashflows" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "fx_conversions" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "recurring_fx_conversions" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "tags" ADD COLUMN "deletedAt" TIMESTAMP(3);
