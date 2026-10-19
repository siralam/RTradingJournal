-- FxRate.providerAsOf: when the PROVIDER published the quote
-- (`time_last_update_unix`), as distinct from `updatedAt` (when we last wrote
-- the row / last reached the provider). ExchangeRate-API's open endpoint
-- republishes roughly daily, so those two can differ by ~24h.
--
-- Nullable with NO backfill on purpose: existing rows have no such fact, and
-- inventing one would be exactly the fabricated value convention 14 forbids.
-- They surface as an unknown vintage until the next refresh writes a real one.
ALTER TABLE "FxRate" ADD COLUMN "providerAsOf" TIMESTAMP(3);
