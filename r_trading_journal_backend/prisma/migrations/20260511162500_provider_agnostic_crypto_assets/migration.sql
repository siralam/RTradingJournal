-- Introduce provider-agnostic crypto assets. Positions now point at our
-- internal CryptoAsset row; provider-specific identifiers live in the mapping
-- table so changing providers does not require changing position rows.

-- CreateTable
CREATE TABLE "crypto_assets" (
    "id" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT,
    "network" TEXT,
    "contractAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crypto_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crypto_provider_mappings" (
    "id" TEXT NOT NULL,
    "cryptoAssetId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAssetId" TEXT NOT NULL,
    "providerSymbol" TEXT,
    "providerPair" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crypto_provider_mappings_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Position" ADD COLUMN "cryptoAssetId" TEXT;

-- Backfill existing CoinGecko-backed crypto positions into internal assets.
-- The IDs are deterministic text IDs so the migration does not depend on a
-- database UUID extension. They are opaque to callers and can be replaced only
-- through a future data migration if needed.
WITH distinct_coins AS (
    SELECT DISTINCT ON ("coinGeckoId")
        "coinGeckoId",
        UPPER("ticker") AS "symbol"
    FROM "Position"
    WHERE "assetType" = 'CRYPTO'
      AND "coinGeckoId" IS NOT NULL
    ORDER BY "coinGeckoId", "createdAt"
)
INSERT INTO "crypto_assets" ("id", "symbol", "name", "createdAt", "updatedAt")
SELECT
    'crypto_' || md5("coinGeckoId"),
    "symbol",
    "coinGeckoId",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM distinct_coins;

WITH distinct_coins AS (
    SELECT DISTINCT ON ("coinGeckoId")
        "coinGeckoId",
        UPPER("ticker") AS "symbol"
    FROM "Position"
    WHERE "assetType" = 'CRYPTO'
      AND "coinGeckoId" IS NOT NULL
    ORDER BY "coinGeckoId", "createdAt"
)
INSERT INTO "crypto_provider_mappings" (
    "id",
    "cryptoAssetId",
    "provider",
    "providerAssetId",
    "providerSymbol",
    "createdAt",
    "updatedAt"
)
SELECT
    'coingecko_' || md5("coinGeckoId"),
    'crypto_' || md5("coinGeckoId"),
    'coingecko',
    "coinGeckoId",
    "symbol",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM distinct_coins;

UPDATE "Position"
SET "cryptoAssetId" = 'crypto_' || md5("coinGeckoId")
WHERE "assetType" = 'CRYPTO'
  AND "coinGeckoId" IS NOT NULL;

-- Drop provider-coupled column after backfill.
ALTER TABLE "Position" DROP COLUMN "coinGeckoId";

-- CreateIndex
CREATE INDEX "crypto_assets_symbol_idx" ON "crypto_assets"("symbol");

-- CreateIndex
CREATE UNIQUE INDEX "crypto_assets_network_contractAddress_key" ON "crypto_assets"("network", "contractAddress");

-- CreateIndex
CREATE UNIQUE INDEX "crypto_provider_mappings_provider_providerAssetId_key" ON "crypto_provider_mappings"("provider", "providerAssetId");

-- CreateIndex
CREATE INDEX "crypto_provider_mappings_cryptoAssetId_idx" ON "crypto_provider_mappings"("cryptoAssetId");

-- CreateIndex
CREATE INDEX "crypto_provider_mappings_provider_providerSymbol_idx" ON "crypto_provider_mappings"("provider", "providerSymbol");

-- CreateIndex
CREATE INDEX "Position_cryptoAssetId_idx" ON "Position"("cryptoAssetId");

-- AddForeignKey
ALTER TABLE "Position" ADD CONSTRAINT "Position_cryptoAssetId_fkey" FOREIGN KEY ("cryptoAssetId") REFERENCES "crypto_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crypto_provider_mappings" ADD CONSTRAINT "crypto_provider_mappings_cryptoAssetId_fkey" FOREIGN KEY ("cryptoAssetId") REFERENCES "crypto_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
