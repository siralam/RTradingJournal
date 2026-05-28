/**
 * Whitelist of allowed benchmark tickers for `Position.benchmark`.
 *
 * Each entry is also seeded into the daily backfill discovery so that
 * historical prices are present regardless of whether any user currently
 * holds the symbol (see `historical-data/stock-backfiller.ts` and
 * `historical-data/crypto-backfiller.ts`).
 *
 * Lives under `src/common/` so both `positions/` (DTO validation) and
 * `historical-data/` (backfill discovery) can import it without inverting
 * the architectural layering (`historical-data/` is conceptually below
 * `positions/`).
 *
 * Extension: add the symbol here and ensure it is reachable by either the
 * stock or crypto backfiller. For new crypto benchmarks: add to the
 * whitelist, extend `BENCHMARK_CRYPTO_ASSET_IDS` (TypeScript will require
 * the new key), and add a SQL seed migration mirroring
 * `prisma/migrations/20260528000100_seed_benchmark_crypto_assets/`.
 *
 * **Yahoo / provider symbol assumption (stock benchmarks)** — Yahoo's
 * `v8/finance/chart` API accepts these bare US tickers without an exchange
 * suffix. If a future benchmark is non-US-listed, supply the canonical
 * exchange-qualified form (e.g. `'2330.TW'`) the way per-position
 * `canonicalSymbol` does, otherwise the daily backfill will log an error
 * for that key indefinitely.
 */
export const SUPPORTED_BENCHMARKS = [
  'SPY',
  'QQQ',
  'IWM',
  'SPMO',
  'VTI',
  'VXUS',
  'ARKK',
  'BTC',
  'ETH',
] as const;

export type SupportedBenchmark = (typeof SUPPORTED_BENCHMARKS)[number];

const CRYPTO_BENCHMARKS = new Set<SupportedBenchmark>(['BTC', 'ETH']);

export type CryptoBenchmark = Extract<SupportedBenchmark, 'BTC' | 'ETH'>;

export function isCryptoBenchmark(symbol: string): symbol is CryptoBenchmark {
  return CRYPTO_BENCHMARKS.has(symbol as SupportedBenchmark);
}

export function getStockBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => !isCryptoBenchmark(s));
}

export function getCryptoBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => isCryptoBenchmark(s));
}

/**
 * Deterministic `CryptoAsset.id` values seeded by the
 * `20260528000100_seed_benchmark_crypto_assets` migration. Used by the
 * crypto backfiller to enqueue benchmark price history regardless of whether
 * any user holds the asset. Note that a user-held BTC/ETH position may
 * reference a *different* `CryptoAsset.id` (created via the symbol-search
 * flow). The two id streams coexist intentionally — benchmark history is its
 * own series, independent of any user's holdings.
 *
 * The `Record<CryptoBenchmark, string>` typing means TypeScript will fail
 * to compile if a new crypto symbol is added to `CRYPTO_BENCHMARKS` without
 * a matching seeded id here.
 */
export const BENCHMARK_CRYPTO_ASSET_IDS: Record<CryptoBenchmark, string> = {
  BTC: 'crypto_benchmark_btc',
  ETH: 'crypto_benchmark_eth',
};
