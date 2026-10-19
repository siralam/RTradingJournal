/**
 * The benchmarks a user may compare against (the "whitelist"). The backend
 * validates position input against it; the web offers exactly these in its
 * pickers.
 *
 * Adding one also needs backend work so its history is filled: see
 * `r_trading_journal_backend/src/common/benchmarks.ts`.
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

export function isSupportedBenchmark(
  symbol: string,
): symbol is SupportedBenchmark {
  return (SUPPORTED_BENCHMARKS as readonly string[]).includes(symbol);
}
