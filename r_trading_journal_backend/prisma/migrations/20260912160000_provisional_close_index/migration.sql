-- Index the provisional rows so the staleness check is not a full scan.
--
-- The ADR-76 marker migration justified having no index by saying the only
-- reader would be "a rare maintenance query". The Phase-3 sweep made that
-- reader a 5-minute cron, which invalidated the premise: in the expected
-- steady state (no stale rows) an unindexed
-- `WHERE isProvisional AND date < cutoff` has to traverse every row in every
-- chunk before returning empty, and this table grows without bound.
--
-- PARTIAL on `isProvisional`, so the index holds only the handful of rows that
-- are actually provisional rather than one entry per bar ever ingested — the
-- steady state is a few rows or none, and the write cost on a normal settled
-- ingest is nothing, because those rows do not qualify for the index at all.
--
-- Registered in `prisma/partial-index-guard.sql` in the same change: a partial
-- index is invisible to Prisma and `migrate dev` would otherwise generate a
-- DROP for it (ADR-16).
CREATE INDEX "idx_stock_price_provisional"
  ON "stock_price_history" ("date")
  WHERE "isProvisional";
