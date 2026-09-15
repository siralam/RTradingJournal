import {
  SUPPORTED_BENCHMARKS,
  type SupportedBenchmark,
} from '../../ds-primitives/benchmark-select';

// Chart palette — shared by the Recharts strokes and the legend/tooltip
// swatches. CSS variables, so the colours follow the light/dark theme; they
// work in SVG presentation attributes (`stroke`, `fill`) in every browser we
// support. Values live in globals.css (`--chart-series-*`).
export const PORTFOLIO_COLOR = 'var(--color-primary)';
/** Ring drawn around a hovered point — the card colour, so the dot looks cut
 * out of the card. */
export const CHART_DOT_RING_COLOR = 'var(--color-surface)';
/** Slot colors: a benchmark's color is its position in the SELECTION, not a
 * per-ticker constant — removing one shifts the later picks down a slot.
 * High-chroma hues (vs the spec's muted picks): the lines render at 45%
 * opacity, which washed low-chroma colors into one grey — saturation is
 * what keeps them apart, the opacity keeps them subdued. The three slots
 * stay mutually distinct under common red-green CVD; blue-vs-purple (the
 * portfolio line vs slot 0) is the weak pair there, so color is never the
 * sole channel — legend, tooltip, and picker always pair a line with its
 * ticker text. */
export const BENCHMARK_SLOT_COLORS = [
  'var(--chart-series-1)', // purple — slot 0
  'var(--chart-series-2)', // teal   — slot 1
  'var(--chart-series-3)', // amber  — slot 2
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
