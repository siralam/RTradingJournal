-- Seed deterministic CryptoAsset rows used as the keys for unconditional
-- benchmark price-history backfill (BTC, ETH). The ids match the constants
-- in src/common/benchmarks.ts (BENCHMARK_CRYPTO_ASSET_IDS) so the
-- CryptoBackfiller can enqueue them statically.
--
-- These rows are intentionally separate from any user-created BTC/ETH
-- CryptoAsset rows (which come from the symbol-search flow and may have
-- different ids). Two parallel BTC series are acceptable — the benchmark
-- series is its own dataset; user positions read price history keyed by
-- their own cryptoAssetId.
--
-- No CryptoProviderMapping rows are required: the CryptoBackfiller derives
-- the CryptoCompare symbol ("BTC") and Binance pair ("BTCUSDT") from
-- CryptoAsset.symbol when no mapping is present (see crypto-backfiller.ts
-- `resolveSymbols`). CoinGecko mapping is NOT seeded because these rows are
-- not eligible for user position creation (`positions.service.ts` requires a
-- coingecko mapping for CRYPTO positions and we don't want users to select
-- the benchmark row by accident).

INSERT INTO "crypto_assets" ("id", "symbol", "name", "createdAt", "updatedAt")
VALUES
    ('crypto_benchmark_btc', 'BTC', 'Bitcoin (Benchmark)', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    ('crypto_benchmark_eth', 'ETH', 'Ethereum (Benchmark)', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
