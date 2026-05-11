-- Store CoinGecko market ranking metadata for the crypto selector.
-- The frontend-facing list is refreshed by a scheduled backend job and served
-- from Redis; these columns provide durable fallback storage when Redis is cold.

ALTER TABLE "crypto_assets"
ADD COLUMN "marketCapRank" INTEGER,
ADD COLUMN "marketCap" DECIMAL(65,30),
ADD COLUMN "totalVolume" DECIMAL(65,30),
ADD COLUMN "imageUrl" TEXT,
ADD COLUMN "marketDataUpdatedAt" TIMESTAMP(3),
ADD COLUMN "marketDataSyncedAt" TIMESTAMP(3);

CREATE INDEX "crypto_assets_marketCapRank_idx" ON "crypto_assets"("marketCapRank");
CREATE INDEX "crypto_assets_marketDataSyncedAt_idx" ON "crypto_assets"("marketDataSyncedAt");
