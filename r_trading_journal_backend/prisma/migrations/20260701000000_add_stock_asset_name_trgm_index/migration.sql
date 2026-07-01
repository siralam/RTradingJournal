-- Trigram GIN index on stock_assets.name for the DB-first symbol search's
-- case-insensitive company-NAME substring match (`name ILIKE '%term%'`). This
-- becomes the HOT path once the daily US-universe enumeration pre-populates
-- ~10k rows (ADR-49) — without a trigram index that match is a sequential scan.
--
-- pg_trgm supplies the `gin_trgm_ops` operator class, so the extension must
-- exist BEFORE the index. Unlike our other raw indexes (the partial
-- `idx_stock_asset_pending_name`, invisible to Prisma per ADR-16), this GIN index
-- IS declared in schema.prisma as
--   @@index([name(ops: raw("gin_trgm_ops"))], type: Gin, map: "idx_stock_asset_name_trgm")
-- so Prisma MANAGES it and will not drift-drop it on a later `migrate dev`. The
-- `CREATE INDEX` line below is Prisma's own generated DDL (via `migrate diff`),
-- kept verbatim so the schema<->migration round-trip shows no diff. Only the
-- CREATE EXTENSION is hand-added (Prisma cannot emit it without the
-- `postgresqlExtensions` preview, which we deliberately do not enable).

-- NOTE: pg_trgm can only index-accelerate patterns with at least one full
-- trigram, i.e. search terms of >= 3 characters. A 1-2 char name substring
-- (`name ILIKE '%aa%'`) still falls back to a sequential scan — benign at ~10k
-- rows (a few ms), and the primary search path is the `canonicalSymbol` btree
-- prefix anyway, with name-substring only the secondary fill.

-- Enable trigram matching (idempotent; mirrors how pgcrypto / timescaledb are enabled).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "idx_stock_asset_name_trgm" ON "stock_assets" USING GIN ("name" gin_trgm_ops);
