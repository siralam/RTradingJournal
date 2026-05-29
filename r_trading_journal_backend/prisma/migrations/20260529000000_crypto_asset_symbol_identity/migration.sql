-- CryptoAsset symbol-identity overhaul (DECISIONS.md ADR-23 / ADR-24).
--
-- Goal: make CryptoAsset a provider-neutral, symbol-canonical master table.
--   * crypto_assets.id and crypto_provider_mappings.id become neutral UUIDs
--     (were `crypto_${md5(coinGeckoId)}` / `coingecko_${md5(...)}` — a
--     third-party id baked into our primary keys).
--   * symbol becomes UNIQUE: exactly one row per symbol = the highest
--     market-cap-rank asset for that symbol.
--   * network + contractAddress (and their @@unique that never fired for L1
--     natives because (NULL,NULL) <> (NULL,NULL)) are replaced by an optional
--     `contractAddresses` JSON metadata map.
--   * the benchmark-seeded crypto_benchmark_btc / _eth duplicate rows collapse
--     into the canonical symbol rows, removing the duplicate BTC/ETH history.
--
-- FK-safe strategy: INSERT the new-UUID winner rows FIRST, then repoint every
-- referrer (Position, crypto_provider_mappings, crypto_price_history,
-- backfill_state) to the new id, then DELETE the old rows. The new id always
-- exists before anything references it, so no FK ordering hazard and no reliance
-- on ON UPDATE CASCADE. crypto_price_history + backfill_state have NO FK to
-- crypto_assets (verified), so they are repointed manually. Loser price-history
-- / backfill / provider-mapping rows are deleted; the canonical row re-backfills
-- naturally on the next daily cron.

-- INVARIANT: this file must stay transaction-compatible. Prisma `migrate deploy`
-- wraps each migration in a single transaction UNLESS it contains a statement
-- Postgres cannot run inside one (e.g. CREATE INDEX CONCURRENTLY, ALTER TYPE ...
-- ADD VALUE). Every statement here is transactional, so a mid-failure rolls the
-- whole thing back atomically — which is exactly what protects the destructive
-- repoint/delete steps below. Do NOT add a non-transactional statement without
-- splitting it into its own migration.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Replace the singular network/contractAddress (+ broken unique) with the
--    optional JSON metadata map. Done up front so the winner-copy below works on
--    the final column set. Population of contractAddresses is deferred.
DROP INDEX IF EXISTS "crypto_assets_network_contractAddress_key";
DROP INDEX IF EXISTS "crypto_assets_symbol_idx";
ALTER TABLE "crypto_assets" DROP COLUMN IF EXISTS "network";
ALTER TABLE "crypto_assets" DROP COLUMN IF EXISTS "contractAddress";
ALTER TABLE "crypto_assets" ADD COLUMN "contractAddresses" JSONB;

-- 2. Canonical winner per symbol + a fresh UUID for each.
--    Winner = lowest non-null marketCapRank; NULL rank last; deterministic id
--    tiebreak. Provider upserts store uppercase symbols, so dedupe on raw symbol.
CREATE TEMP TABLE _crypto_winner AS
SELECT DISTINCT ON ("symbol")
  "symbol"                AS symbol,
  "id"                    AS winner_old_id,
  gen_random_uuid()::text AS winner_new_id
FROM "crypto_assets"
ORDER BY "symbol",
         ("marketCapRank" IS NULL),  -- non-null ranks first
         "marketCapRank" ASC,
         "id" ASC;

-- Map EVERY existing asset id -> its symbol's winner new id.
CREATE TEMP TABLE _crypto_idmap AS
SELECT a."id" AS old_id, w.winner_new_id AS new_id, w.winner_old_id AS winner_old_id
FROM "crypto_assets" a
JOIN _crypto_winner w ON a."symbol" = w.symbol;

-- 3. Insert the winner rows under their NEW uuid (copy all surviving columns).
--    Symbol is not yet unique (index created in step 8), so the transient
--    duplicate symbol (old winner row + new winner row) is allowed here.
INSERT INTO "crypto_assets" (
  "id", "symbol", "name", "kind", "contractAddresses",
  "marketCapRank", "marketCap", "totalVolume", "imageUrl",
  "marketDataUpdatedAt", "marketDataSyncedAt", "createdAt", "updatedAt"
)
SELECT
  w.winner_new_id, a."symbol", a."name", a."kind", a."contractAddresses",
  a."marketCapRank", a."marketCap", a."totalVolume", a."imageUrl",
  a."marketDataUpdatedAt", a."marketDataSyncedAt", a."createdAt", a."updatedAt"
FROM "crypto_assets" a
JOIN _crypto_winner w ON a."id" = w.winner_old_id;

-- 4. Repoint referrers to the new winner id (target exists from step 3).

-- 4a. Position: every crypto position (winner's or loser's) now points at the
--     canonical winner's new id.
UPDATE "Position" p
SET "cryptoAssetId" = m.new_id
FROM _crypto_idmap m
WHERE p."cryptoAssetId" = m.old_id;

-- 4b. crypto_provider_mappings: drop loser-coin mappings (a loser coin no longer
--     has a CryptoAsset row, and keeping its CoinGecko mapping on the canonical
--     asset would make live-price lookup ambiguous), then repoint winner-coin
--     mappings to the new id.
DELETE FROM "crypto_provider_mappings" pm
USING _crypto_idmap m
WHERE pm."cryptoAssetId" = m.old_id
  AND m.old_id <> m.winner_old_id;

UPDATE "crypto_provider_mappings" pm
SET "cryptoAssetId" = m.new_id
FROM _crypto_idmap m
WHERE pm."cryptoAssetId" = m.old_id;

-- 4c. crypto_price_history (no FK): delete loser series (winner re-backfills),
--     repoint winner series to the new id.
DELETE FROM "crypto_price_history" h
USING _crypto_idmap m
WHERE h."cryptoAssetId" = m.old_id
  AND m.old_id <> m.winner_old_id;

UPDATE "crypto_price_history" h
SET "cryptoAssetId" = m.new_id
FROM _crypto_idmap m
WHERE h."cryptoAssetId" = m.old_id;

-- 4d. backfill_state (no FK; CRYPTO key = cryptoAssetId): delete losers, repoint
--     winners. BackfillState is @@map-ed to "backfill_state"; assetClass is the
--     BackfillAssetClass enum.
DELETE FROM "backfill_state" b
USING _crypto_idmap m
WHERE b."assetClass" = 'CRYPTO'
  AND b."key" = m.old_id
  AND m.old_id <> m.winner_old_id;

UPDATE "backfill_state" b
SET "key" = m.new_id
FROM _crypto_idmap m
WHERE b."assetClass" = 'CRYPTO'
  AND b."key" = m.old_id;

-- 5. Delete all OLD crypto_assets rows (old winner rows + loser rows). Nothing
--    references old ids anymore — Position/mappings repointed, price-history /
--    backfill repointed or deleted.
DELETE FROM "crypto_assets" a
USING _crypto_idmap m
WHERE a."id" = m.old_id;

-- 6. Regenerate mapping ids to neutral UUIDs (nothing FKs to mapping.id).
UPDATE "crypto_provider_mappings"
SET "id" = gen_random_uuid()::text;

-- 7. Enforce one row per symbol.
CREATE UNIQUE INDEX "crypto_assets_symbol_key" ON "crypto_assets"("symbol");

DROP TABLE _crypto_idmap;
DROP TABLE _crypto_winner;
