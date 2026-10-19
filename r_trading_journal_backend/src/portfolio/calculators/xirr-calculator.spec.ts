import { Decimal } from '../../common/decimal';
import { calculateXirr, XirrCashflow } from './xirr-calculator';

const D = (n: number | string): Decimal => new Decimal(n);
const date = (iso: string): Date => new Date(iso);

/**
 * Independently re-compute NPV at a candidate annualised rate and assert it
 * is near zero. This is the defining property of XIRR — robust to small
 * implementation tweaks and exact-tolerance choices.
 */
function npvAt(rate: number, flows: XirrCashflow[]): number {
  const t0 = flows.reduce(
    (m, c) => (c.date.getTime() < m ? c.date.getTime() : m),
    flows[0].date.getTime(),
  );
  let s = 0;
  for (const f of flows) {
    const years = (f.date.getTime() - t0) / 86400000 / 365;
    s += f.amount.toNumber() / Math.pow(1 + rate, years);
  }
  return s;
}

describe('calculateXirr', () => {
  describe('degenerate inputs', () => {
    it('returns null for an empty series', () => {
      expect(calculateXirr([])).toBeNull();
    });

    it('returns null for a single cashflow', () => {
      expect(
        calculateXirr([{ amount: D(-100), date: date('2024-01-01') }]),
      ).toBeNull();
    });

    it('returns null when all cashflows are positive (no sign change)', () => {
      expect(
        calculateXirr([
          { amount: D(100), date: date('2024-01-01') },
          { amount: D(100), date: date('2024-06-01') },
        ]),
      ).toBeNull();
    });

    it('returns null when all cashflows are negative (no sign change)', () => {
      expect(
        calculateXirr([
          { amount: D(-100), date: date('2024-01-01') },
          { amount: D(-100), date: date('2024-06-01') },
        ]),
      ).toBeNull();
    });

    it('returns null when all cashflows occur on the same date', () => {
      expect(
        calculateXirr([
          { amount: D(-100), date: date('2024-01-01') },
          { amount: D(150), date: date('2024-01-01') },
        ]),
      ).toBeNull();
    });
  });

  describe('exact-rate cases', () => {
    it('returns ≈0 when the terminal value equals the deposit one year later', () => {
      const flows: XirrCashflow[] = [
        { amount: D(-1000), date: date('2024-01-01') },
        { amount: D(1000), date: date('2025-01-01') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(Math.abs(r.toNumber())).toBeLessThan(1e-6);
    });

    it('returns ≈10% for a 100→110 one-year roundtrip', () => {
      const flows: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(110), date: date('2024-12-31') }, // 365 days later
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(r.toNumber()).toBeCloseTo(0.1, 6);
      expect(Math.abs(npvAt(r.toNumber(), flows))).toBeLessThan(1e-6);
    });

    it('returns ≈100% for a -100 → +200 one-year double', () => {
      const flows: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(200), date: date('2024-12-31') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(r.toNumber()).toBeCloseTo(1.0, 6);
    });

    it('returns a deeply negative rate for a near-total loss', () => {
      // Deposit 1000, NAV 10 a year later → ~-99%.
      const flows: XirrCashflow[] = [
        { amount: D(-1000), date: date('2024-01-01') },
        { amount: D(10), date: date('2024-12-31') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(r.toNumber()).toBeCloseTo(-0.99, 4);
      expect(r.toNumber()).toBeGreaterThan(-1);
    });

    it('returns negative XIRR for a partial loss', () => {
      // Deposit 1000, withdraw 900 a year later → ~ -10%.
      const flows: XirrCashflow[] = [
        { amount: D(-1000), date: date('2024-01-01') },
        { amount: D(900), date: date('2024-12-31') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(r.toNumber()).toBeCloseTo(-0.1, 6);
    });
  });

  describe('multi-cashflow cases', () => {
    it('matches Excel XIRR for an irregular series (two deposits + one terminal)', () => {
      // Excel reference computation: XIRR for these flows ≈ 0.1348 (13.48%).
      const flows: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(-100), date: date('2024-07-01') }, // ~182 days
        { amount: D(220), date: date('2024-12-31') }, // ~365 days
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      // Property check: NPV at the returned rate is ≈ 0.
      expect(Math.abs(npvAt(r.toNumber(), flows))).toBeLessThan(1e-6);
      // Sanity range — it really is somewhere around 13–14%.
      expect(r.toNumber()).toBeGreaterThan(0.12);
      expect(r.toNumber()).toBeLessThan(0.15);
    });

    it('handles a withdrawal mid-period followed by a residual NAV', () => {
      // Deposit 1000 at start, withdraw 500 at 6 months, NAV 600 at 1 year.
      // Net: invested 1000, got back 500 + 600 = 1100 over a year, with the
      // 500 returned earlier than the 600 — so XIRR > 10%.
      const flows: XirrCashflow[] = [
        { amount: D(-1000), date: date('2024-01-01') },
        { amount: D(500), date: date('2024-07-01') },
        { amount: D(600), date: date('2024-12-31') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(Math.abs(npvAt(r.toNumber(), flows))).toBeLessThan(1e-6);
      expect(r.toNumber()).toBeGreaterThan(0.1);
    });

    it('cashflow order does not affect the result', () => {
      const a: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(-100), date: date('2024-07-01') },
        { amount: D(220), date: date('2024-12-31') },
      ];
      const b: XirrCashflow[] = [a[2], a[0], a[1]];
      expect(calculateXirr(a)!.toNumber()).toBeCloseTo(
        calculateXirr(b)!.toNumber(),
        9,
      );
    });

    it('returns ≈0 when terminal value exactly equals net invested capital and time has passed', () => {
      // Deposit 1000, deposit 500 mid-year, terminal 1500 at year-end.
      // Net result: zero return → XIRR ≈ 0.
      const flows: XirrCashflow[] = [
        { amount: D(-1000), date: date('2024-01-01') },
        { amount: D(-500), date: date('2024-07-01') },
        { amount: D(1500), date: date('2024-12-31') },
      ];
      const r = calculateXirr(flows)!;
      expect(r).not.toBeNull();
      expect(Math.abs(r.toNumber())).toBeLessThan(1e-6);
    });
  });

  describe('annualisation', () => {
    it('annualises sub-year returns: 10% gain over 6 months ≈ 21% annualised', () => {
      // Deposit 100, NAV 110 after 182 days. Annualised: (1.10)^(365/182) − 1 ≈ 0.21.
      const flows: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(110), date: date('2024-07-01') },
      ];
      const r = calculateXirr(flows)!;
      const expected = Math.pow(1.1, 365 / 182) - 1;
      expect(r.toNumber()).toBeCloseTo(expected, 6);
    });

    it('de-annualises multi-year returns: 100→200 over 2 years ≈ 41.4%', () => {
      // (2)^(1/2) − 1 ≈ 0.41421.
      const flows: XirrCashflow[] = [
        { amount: D(-100), date: date('2024-01-01') },
        { amount: D(200), date: date('2025-12-31') }, // ~730 days
      ];
      const r = calculateXirr(flows)!;
      const expected = Math.pow(2, 365 / 730) - 1;
      expect(r.toNumber()).toBeCloseTo(expected, 4);
    });
  });
});
