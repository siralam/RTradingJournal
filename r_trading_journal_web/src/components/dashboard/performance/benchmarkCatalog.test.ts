import { describe, it, expect } from 'vitest';
import { SUPPORTED_BENCHMARKS } from '@rtj/shared';
import { BENCHMARK_CATALOG } from './benchmarkCatalog';

describe('BENCHMARK_CATALOG', () => {
  // A symbol added to the shared whitelist must also get a display entry,
  // or it shows in the position picker but never in the chart's Compare list.
  it('has exactly one entry per whitelisted benchmark', () => {
    const symbols = BENCHMARK_CATALOG.map((e) => e.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
    expect([...symbols].sort()).toEqual([...SUPPORTED_BENCHMARKS].sort());
  });
});
