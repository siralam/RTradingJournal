-- Mark a stock close that is OUR OWN post-session live quote standing in for a
-- settled provider bar (ADR-76).
--
-- Why a column and not a derivation: the nearest proxy would be
-- "date > backfill_state.latestFilled", which gives the WRONG answer in the
-- exact case this feature exists for. When the provider returns close:null for
-- a day but real bars for the following day, the watermark advances past the
-- unreconciled day and the derivation reports "reconciled".
--
-- DEFAULT false backfills every existing row as settled, which is correct:
-- until this migration the provider backfill was the only writer.
--
-- `stock_price_history` is a TimescaleDB hypertable. Adding a nullable-with-
-- default column is a catalog-only operation in PG11+ (no table rewrite, no
-- chunk rewrite), so this is safe on a hypertable with many chunks. No index is
-- added: the only planned reader scans for stale provisional rows, which is a
-- rare maintenance query, and an index here would be written on every bar
-- ingest to serve it.
ALTER TABLE "stock_price_history"
  ADD COLUMN "isProvisional" BOOLEAN NOT NULL DEFAULT false;
