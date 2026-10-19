import { describe, it, expect } from 'vitest';
import { computeYAxis } from './chartAxis';

describe('computeYAxis', () => {
  it('always includes 0 in the domain and as a tick', () => {
    for (const values of [
      [0.01, 0.05, 0.12], // all positive
      [-0.02, -0.08], // all negative
      [-0.03, 0.07], // mixed
      [], // no data
    ]) {
      const { domain, ticks } = computeYAxis(values);
      expect(domain[0]).toBeLessThanOrEqual(0);
      expect(domain[1]).toBeGreaterThanOrEqual(0);
      expect(ticks).toContain(0);
    }
  });

  it('bounds the data with headroom and evenly-spaced round ticks', () => {
    const { domain, ticks } = computeYAxis([-0.052, 0.11]);
    expect(domain[0]).toBeLessThanOrEqual(-0.052);
    expect(domain[1]).toBeGreaterThanOrEqual(0.11);
    // Even spacing.
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i] - ticks[i - 1]).toBeCloseTo(ticks[1] - ticks[0], 10);
    }
    // Ticks ascend and cover the domain.
    expect(ticks[0]).toBeGreaterThanOrEqual(domain[0]);
    expect(ticks[ticks.length - 1]).toBeLessThanOrEqual(domain[1]);
  });

  it('floors the bottom to a HALF step so a small dip does not open an empty band', () => {
    // −5.2% low with the resulting 2.5% step floors to the half-step −6.25%,
    // not a whole −7.5% band below the data.
    const { domain } = computeYAxis([-0.052, 0.08]);
    expect(domain[0]).toBe(-0.0625);
  });

  it('keeps a visible band for a flat series (span floor)', () => {
    const { domain } = computeYAxis([0, 0, 0]);
    expect(domain[1]).toBeGreaterThan(0);
  });

  it('ignores non-finite values', () => {
    const { domain } = computeYAxis([NaN, Infinity, -0.01, 0.02]);
    expect(domain[1]).toBeGreaterThanOrEqual(0.02);
    expect(Number.isFinite(domain[0])).toBe(true);
    expect(Number.isFinite(domain[1])).toBe(true);
  });
});
