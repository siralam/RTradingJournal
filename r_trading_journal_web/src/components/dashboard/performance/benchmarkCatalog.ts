import {
  SUPPORTED_BENCHMARKS,
  type SupportedBenchmark,
} from '../../ds-primitives/benchmark-select';

// Chart palette — brand constants shared by the Recharts strokes (SVG
// attributes can't resolve CSS vars) and the legend/tooltip swatches.
export const PORTFOLIO_COLOR = '#2563eb';
/** Slot colors: a benchmark's color is its position in the SELECTION, not a
 * per-ticker constant — removing one shifts the later picks down a slot. */
export const BENCHMARK_SLOT_COLORS = [
  '#9f7fd1', // muted purple — slot 0
  '#5fa9a0', // muted teal   — slot 1
  '#d29a6b', // muted orange — slot 2
] as const;

export const MAX_BENCHMARKS = BENCHMARK_SLOT_COLORS.length;

export type BenchmarkKind = 'usEquity' | 'intlEquity' | 'thematic' | 'crypto';

export interface BenchmarkCatalogEntry {
  symbol: SupportedBenchmark;
  /** i18n key under `dashboard.bench.*` — display name ("S&P 500"). */
  nameKey: string;
  /** i18n key suffix under `dashboard.benchKind.*` — grouping badge. */
  kind: BenchmarkKind;
}

/**
 * Display metadata for the Compare picker. The symbols are the backend
 * whitelist (mirrored in `benchmark-select.tsx`); the friendly names and the
 * kind taxonomy are deliberately presentation-only and live here, not in the
 * asset masters (`DECISIONS.md` ADR-39 — `StockAsset.name` would be the
 * listing name "SPDR S&P 500 ETF Trust", not the wanted "S&P 500").
 */
export const BENCHMARK_CATALOG: readonly BenchmarkCatalogEntry[] = [
  { symbol: 'SPY', nameKey: 'dashboard.bench.SPY', kind: 'usEquity' },
  { symbol: 'QQQ', nameKey: 'dashboard.bench.QQQ', kind: 'usEquity' },
  { symbol: 'IWM', nameKey: 'dashboard.bench.IWM', kind: 'usEquity' },
  { symbol: 'SPMO', nameKey: 'dashboard.bench.SPMO', kind: 'usEquity' },
  { symbol: 'VTI', nameKey: 'dashboard.bench.VTI', kind: 'usEquity' },
  { symbol: 'VXUS', nameKey: 'dashboard.bench.VXUS', kind: 'intlEquity' },
  { symbol: 'ARKK', nameKey: 'dashboard.bench.ARKK', kind: 'thematic' },
  { symbol: 'BTC', nameKey: 'dashboard.bench.BTC', kind: 'crypto' },
  { symbol: 'ETH', nameKey: 'dashboard.bench.ETH', kind: 'crypto' },
];

export function isSupportedBenchmark(
  symbol: string,
): symbol is SupportedBenchmark {
  return (SUPPORTED_BENCHMARKS as readonly string[]).includes(symbol);
}
