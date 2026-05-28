/**
 * Whitelist of allowed benchmark tickers for `Position.benchmark`.
 *
 * Each entry is also seeded into the daily backfill discovery so that
 * historical prices are present regardless of whether any user currently
 * holds the symbol (see `historical-data/stock-backfiller.ts` and
 * `historical-data/crypto-backfiller.ts`).
 *
 * Extension: add the symbol here and ensure it is reachable by either the
 * stock or crypto backfiller. For new crypto benchmarks, a matching
 * `CryptoAsset` + `CryptoProviderMapping` row must exist (idempotent seed
 * in the crypto backfiller's discovery path).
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

export function isCryptoBenchmark(symbol: string): boolean {
  return CRYPTO_BENCHMARKS.has(symbol as SupportedBenchmark);
}

export function getStockBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => !isCryptoBenchmark(s));
}

export function getCryptoBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => isCryptoBenchmark(s));
}
