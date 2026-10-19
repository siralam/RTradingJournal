import { Decimal, ZERO } from '../../common/decimal';

/**
 * XIRR — money-weighted, annualised rate of return for an irregular cashflow
 * series. Equivalent to Excel/Google Sheets XIRR.
 *
 * Sign convention (must be consistent for a root to exist):
 *   - amount < 0  : money flowing INTO the investment (deposit)
 *   - amount > 0  : money flowing OUT of the investment (withdrawal, terminal NAV)
 *
 * Returns the annualised rate as a Decimal fraction (e.g. 0.1234 for 12.34%).
 * Caller is responsible for multiplying by 100 if a percent is needed.
 *
 * Returns null when XIRR is undefined for the given series:
 *   - fewer than 2 cashflows
 *   - all same sign (no root exists)
 *   - all flows on the same date (return is instantaneous, undefined annualised)
 *   - solver fails to converge within tolerance
 */
export interface XirrCashflow {
  amount: Decimal;
  date: Date;
}

const DAYS_PER_YEAR = 365;
const NEWTON_MAX_ITER = 100;
const BISECTION_MAX_ITER = 200;
const TOL = 1e-9;
const INITIAL_GUESS = 0.1;
const RATE_FLOOR = -0.999999;
const RATE_CEIL = 1e6;

interface NumericFlow {
  amount: number;
  years: number;
}

function npv(rate: number, flows: NumericFlow[]): number {
  let s = 0;
  for (const f of flows) s += f.amount / Math.pow(1 + rate, f.years);
  return s;
}

function dnpv(rate: number, flows: NumericFlow[]): number {
  let s = 0;
  for (const f of flows) {
    s += -f.years * f.amount * Math.pow(1 + rate, -f.years - 1);
  }
  return s;
}

export function calculateXirr(cashflows: XirrCashflow[]): Decimal | null {
  if (cashflows.length < 2) return null;

  let hasPos = false;
  let hasNeg = false;
  for (const c of cashflows) {
    if (c.amount.gt(0)) hasPos = true;
    else if (c.amount.lt(0)) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return null;

  const earliest = cashflows.reduce(
    (m, c) => (c.date.getTime() < m ? c.date.getTime() : m),
    cashflows[0].date.getTime(),
  );
  const latest = cashflows.reduce(
    (m, c) => (c.date.getTime() > m ? c.date.getTime() : m),
    cashflows[0].date.getTime(),
  );
  if (latest === earliest) return null;

  const flows: NumericFlow[] = cashflows.map((c) => ({
    amount: c.amount.toNumber(),
    years: (c.date.getTime() - earliest) / 86400000 / DAYS_PER_YEAR,
  }));

  let rate = INITIAL_GUESS;
  for (let i = 0; i < NEWTON_MAX_ITER; i++) {
    const f = npv(rate, flows);
    if (Math.abs(f) < TOL) return new Decimal(rate);
    const df = dnpv(rate, flows);
    if (df === 0 || !Number.isFinite(df)) break;
    let next = rate - f / df;
    if (!Number.isFinite(next)) break;
    if (next <= RATE_FLOOR) next = (rate + RATE_FLOOR) / 2;
    if (next >= RATE_CEIL) next = (rate + RATE_CEIL) / 2;
    if (Math.abs(next - rate) < TOL) {
      rate = next;
      break;
    }
    rate = next;
  }
  if (Math.abs(npv(rate, flows)) < 1e-6) return new Decimal(rate);

  // Bisection fallback. Newton-Raphson converges in 5–10 iterations on every
  // realistic XIRR series we've seen, so this branch is defensive code rather
  // than a hot path. It is intentionally not unit-tested: defeating Newton's
  // damped iteration on a hand-crafted series is awkward (would require
  // lowering NEWTON_MAX_ITER inside the test) and the cost of leaving the
  // safety net here is one extra forward declaration. Kept so that a
  // pathological future input (multiple sign changes producing a flat NPV
  // region near r ≈ 0.1) returns a valid root rather than null.
  let lo = RATE_FLOOR;
  let hi = RATE_CEIL;
  let fLo = npv(lo, flows);
  let fHi = npv(hi, flows);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi)) return null;
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < BISECTION_MAX_ITER; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, flows);
    if (Math.abs(fMid) < TOL) return new Decimal(mid);
    if (fLo * fMid < 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  const mid = (lo + hi) / 2;
  return Math.abs(npv(mid, flows)) < 1e-3 ? new Decimal(mid) : null;
}

export { ZERO };
