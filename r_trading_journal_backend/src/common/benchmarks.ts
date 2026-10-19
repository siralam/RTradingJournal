/**
 * Backend rules for the benchmark whitelist (`SUPPORTED_BENCHMARKS`, defined
 * in `packages/shared/src/benchmarks.ts`) used by `Position.benchmark`.
 *
 * Each entry is also folded into the daily backfill discovery so that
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
 * stock or crypto backfiller. Crypto benchmarks resolve to the canonical
 * `CryptoAsset` row by **symbol** at runtime (the symbol-identity model —
 * DECISIONS.md ADR-23), so a new crypto benchmark needs no seeded id; it just
 * has to appear in CoinGecko's ranked sync so its `CryptoAsset` row exists.
 *
 * **Yahoo / provider symbol assumption (stock benchmarks)** — Yahoo's
 * `v8/finance/chart` API accepts these bare US tickers without an exchange
 * suffix. If a future benchmark is non-US-listed, supply the canonical
 * exchange-qualified form (e.g. `'2330.TW'`) the way per-position
 * `canonicalSymbol` does, otherwise the daily backfill will log an error
 * for that key indefinitely.
 */
import { SUPPORTED_BENCHMARKS, type SupportedBenchmark } from '@rtj/shared';

// The list itself lives in the shared package so the web app's pickers offer
// exactly what this backend accepts.
export { SUPPORTED_BENCHMARKS, type SupportedBenchmark };

export type CryptoBenchmark = Extract<SupportedBenchmark, 'BTC' | 'ETH'>;

const CRYPTO_BENCHMARKS = new Set<SupportedBenchmark>(['BTC', 'ETH']);

export function isCryptoBenchmark(symbol: string): symbol is CryptoBenchmark {
  return CRYPTO_BENCHMARKS.has(symbol as SupportedBenchmark);
}

export function getStockBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => !isCryptoBenchmark(s));
}

export function getCryptoBenchmarks(): readonly SupportedBenchmark[] {
  return SUPPORTED_BENCHMARKS.filter((s) => isCryptoBenchmark(s));
}
