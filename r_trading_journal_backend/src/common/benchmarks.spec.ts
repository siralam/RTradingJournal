import {
  SUPPORTED_BENCHMARKS,
  getStockBenchmarks,
  getCryptoBenchmarks,
  isCryptoBenchmark,
} from './benchmarks';

/**
 * Lock the public surface of `benchmarks.ts`. The whitelist drives
 * Position-DTO validation and the unconditional backfill discovery on both
 * stock and crypto backfillers, so silent edits to membership / id mapping
 * have downstream effects (e.g. a missing benchmark from the cron → no
 * price history → blank "vs benchmark" comparison forever).
 */
describe('benchmarks (public surface)', () => {
  it('exposes the documented set of supported benchmarks', () => {
    expect(new Set(SUPPORTED_BENCHMARKS)).toEqual(
      new Set([
        'SPY',
        'QQQ',
        'IWM',
        'SPMO',
        'VTI',
        'VXUS',
        'ARKK',
        'BTC',
        'ETH',
      ]),
    );
  });

  it('partitions stock vs crypto correctly (every symbol classified once)', () => {
    const stock = new Set(getStockBenchmarks());
    const crypto = new Set(getCryptoBenchmarks());
    expect(stock.size + crypto.size).toBe(SUPPORTED_BENCHMARKS.length);
    for (const s of SUPPORTED_BENCHMARKS) {
      expect(stock.has(s) !== crypto.has(s)).toBe(true);
    }
  });

  it('classifies BTC and ETH as crypto benchmarks', () => {
    expect(isCryptoBenchmark('BTC')).toBe(true);
    expect(isCryptoBenchmark('ETH')).toBe(true);
    expect(isCryptoBenchmark('SPY')).toBe(false);
    expect(isCryptoBenchmark('NVDA')).toBe(false);
  });

  it('treats the benchmark symbol whitelist as the only crypto identity (no seeded ids)', () => {
    // Symbol-identity model (DECISIONS.md ADR-23): crypto benchmarks resolve to
    // their canonical CryptoAsset row by symbol at runtime — there is no longer
    // a hard-coded id map. This guards against re-introducing provider-coupled
    // seeded ids.
    expect(getCryptoBenchmarks()).toEqual(
      expect.arrayContaining(['BTC', 'ETH']),
    );
    for (const sym of getCryptoBenchmarks()) {
      expect(typeof sym).toBe('string');
      expect(sym).not.toMatch(/^crypto_/); // it's a ticker, not an asset id
    }
  });
});
