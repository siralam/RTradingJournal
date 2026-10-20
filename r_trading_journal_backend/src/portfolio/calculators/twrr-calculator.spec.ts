import { Decimal } from '../../common/decimal';
import { calculateTwrr, TwrrFlow, TwrrNavPoint } from './twrr-calculator';

const D = (n: number | string): Decimal => new Decimal(n);
const p = (day: string, nav: number | string): TwrrNavPoint => ({
  day,
  nav: D(nav),
});
const f = (day: string, base: number | string): TwrrFlow => ({
  day,
  base: D(base),
});

/** Assert the percent result is within a tiny tolerance (string-exact is brittle). */
const expectPct = (got: Decimal | null, want: number): void => {
  expect(got).not.toBeNull();
  expect((got as Decimal).toNumber()).toBeCloseTo(want, 6);
};

describe('calculateTwrr', () => {
  describe('degenerate inputs', () => {
    it('returns null for no points', () => {
      expect(calculateTwrr({ points: [], flows: [] })).toBeNull();
    });

    it('returns null for a single point (no sub-period to measure)', () => {
      expect(
        calculateTwrr({ points: [p('2026-01-01', 100)], flows: [] }),
      ).toBeNull();
    });

    it('returns null when NAV is never positive', () => {
      expect(
        calculateTwrr({
          points: [p('2026-01-01', 0), p('2026-01-02', 0)],
          flows: [],
        }),
      ).toBeNull();
    });
  });

  describe('basic geometric linking', () => {
    it('two points, no flows: simple growth', () => {
      // 100 → 150 = +50%
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 100), p('2026-01-02', 150)],
          flows: [],
        }),
        50,
      );
    });

    it('links sub-period factors geometrically (1.1 × 1.1 − 1 = 21%)', () => {
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 100),
            p('2026-01-02', 110),
            p('2026-01-03', 121),
          ],
          flows: [],
        }),
        21,
      );
    });
  });

  describe('cash-flow neutralisation (the whole point of TWR)', () => {
    // Two 10% growth legs around a mid-window DEPOSIT must still give 21%,
    // regardless of the deposit SIZE — that independence is what distinguishes
    // TWR from a money-weighted return.
    const series = (depositSize: number): TwrrNavPoint[] => [
      p('2026-01-01', 100), // initial capital
      p('2026-01-02', 110), // +10%
      p('2026-01-03', 110 + depositSize), // deposit lands (no market move that day)
      p('2026-01-04', (110 + depositSize) * 1.1), // +10%
    ];
    const flows = (depositSize: number): TwrrFlow[] => [
      f('2026-01-01', 100),
      f('2026-01-03', depositSize),
    ];

    it('a 1,000 mid-window deposit is neutralised → 21%', () => {
      expectPct(
        calculateTwrr({ points: series(1000), flows: flows(1000) }),
        21,
      );
    });

    it('a 50,000 mid-window deposit gives the SAME 21% (size-independent)', () => {
      expectPct(
        calculateTwrr({ points: series(50000), flows: flows(50000) }),
        21,
      );
    });

    it('a mid-window WITHDRAWAL is likewise neutralised → 21%', () => {
      // 1000 → 1100 (+10%) → withdraw 500 (→600) → 660 (+10%)
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 1000),
            p('2026-01-02', 1100),
            p('2026-01-03', 600),
            p('2026-01-04', 660),
          ],
          flows: [f('2026-01-01', 1000), f('2026-01-03', -500)],
        }),
        21,
      );
    });
  });

  describe('lenient gap chaining', () => {
    it('a missing (gap) day simply links its neighbours', () => {
      // 2026-01-02 absent (a §6.3 gap the sweep omitted): 100 → 120 = +20%
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 100), p('2026-01-03', 120)],
          flows: [],
        }),
        20,
      );
    });
  });

  describe('inception window: leading pre-investment zeros', () => {
    it('skips zero-NAV days before the first deposit', () => {
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 0),
            p('2026-01-02', 0),
            p('2026-01-03', 100), // first deposit establishes capital
            p('2026-01-04', 110),
          ],
          flows: [f('2026-01-03', 100)],
        }),
        10,
      );
    });
  });

  describe('zero-crossing reset (owner-chosen "restart the story")', () => {
    it('wipeout then recovery shows ONLY the post-recovery return', () => {
      // 10k → 8k → 0 (wiped), redeposit 10k → 15k. Reset discards the wipe;
      // result is the +50% earned on the fresh capital.
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 10000),
            p('2026-01-02', 8000),
            p('2026-01-03', 0),
            p('2026-01-04', 10000), // fresh deposit recovery
            p('2026-01-05', 15000),
          ],
          flows: [f('2026-01-01', 10000), f('2026-01-04', 10000)],
        }),
        50,
      );
    });

    it('returns null when the recovery lands exactly on the terminal', () => {
      // No measurable sub-period after the reset → not 0%, but null.
      expect(
        calculateTwrr({
          points: [
            p('2026-01-01', 10000),
            p('2026-01-02', 0),
            p('2026-01-03', 5000), // recovery == terminal
          ],
          flows: [f('2026-01-01', 10000), f('2026-01-03', 5000)],
        }),
      ).toBeNull();
    });
  });

  describe('terminal total loss / debt', () => {
    it('staying wiped through the terminal reads −100%', () => {
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 10000),
            p('2026-01-02', 0),
            p('2026-01-03', 0),
          ],
          flows: [f('2026-01-01', 10000)],
        }),
        -100,
      );
    });

    it('a terminal NAV driven NEGATIVE (debt) is floored at −100%', () => {
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 10000), p('2026-01-02', -2000)],
          flows: [f('2026-01-01', 10000)],
        }),
        -100,
      );
    });

    it('a terminal 0 reached by WITHDRAWAL (not loss) reads ~0%, not −100%', () => {
      // Withdrawing the whole balance is not a loss.
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 10000), p('2026-01-02', 0)],
          flows: [f('2026-01-01', 10000), f('2026-01-02', -10000)],
        }),
        0,
      );
    });
  });

  describe('a loss then partial recovery (no zero-crossing)', () => {
    it('stays a single linked chain when NAV never hits ≤ 0', () => {
      // 100 → 50 (−50%) → 75 (+50%): 0.5 × 1.5 − 1 = −25%
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 100),
            p('2026-01-02', 50),
            p('2026-01-03', 75),
          ],
          flows: [],
        }),
        -25,
      );
    });
  });

  describe('flow boundary semantics (half-open (a, b])', () => {
    it('a flow dated exactly on the ANCHOR day is excluded from the next sub-period', () => {
      // Anchor NAV 110 already includes the +100 day1 deposit; the next leg
      // (110 → 121) must read a clean +10%, not double-count the deposit.
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 110), p('2026-01-02', 121)],
          flows: [f('2026-01-01', 100)],
        }),
        10,
      );
    });

    it('absorbs MULTIPLE flows on the same day into one sub-period', () => {
      // day2: +600 and −100 = net +500 deposit lands (1000 → 1500, no market
      // move that day), then +10% to 1650. The deposit day is fully neutralised,
      // so only the real +10% leg shows — proving BOTH same-day flows were
      // counted (miscounting either would skew the factor far off 10%).
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-01', 1000),
            p('2026-01-02', 1500),
            p('2026-01-03', 1650),
          ],
          flows: [
            f('2026-01-01', 1000),
            f('2026-01-02', 600),
            f('2026-01-02', -100),
          ],
        }),
        10,
      );
    });

    it('subtracts a flow landing on the TERMINAL day from the final factor', () => {
      // 1000 → +10% → 1100, then a +900 deposit on the terminal day → 2000.
      // The deposit must not register as performance: terminal factor = 1.1.
      expectPct(
        calculateTwrr({
          points: [p('2026-01-01', 1000), p('2026-01-02', 2000)],
          flows: [f('2026-01-01', 1000), f('2026-01-02', 900)],
        }),
        10,
      );
    });
  });

  describe('input robustness', () => {
    it('sorts non-ascending points defensively (same answer as sorted)', () => {
      // Deliberately scrambled order; the one-way flow cursor must not corrupt.
      expectPct(
        calculateTwrr({
          points: [
            p('2026-01-03', 121),
            p('2026-01-01', 100),
            p('2026-01-02', 110),
          ],
          flows: [],
        }),
        21,
      );
    });
  });

  describe('reset semantic pinned (withdrawal-to-zero then recover)', () => {
    it('treats a full withdrawal-to-zero like any zero-crossing: resets the story', () => {
      // 10k → withdraw all (→0) → redeposit 10k. By the owner-chosen reset rule
      // this restarts at the recovery; with no post-recovery period → null.
      // (Pins the zero-crossing behaviour so a future edit cannot silently flip it.)
      expect(
        calculateTwrr({
          points: [
            p('2026-01-01', 10000),
            p('2026-01-02', 0),
            p('2026-01-03', 10000),
          ],
          flows: [
            f('2026-01-01', 10000),
            f('2026-01-02', -10000),
            f('2026-01-03', 10000),
          ],
        }),
      ).toBeNull();
    });
  });

  describe('exact Decimal results (precision contract, no float wobble)', () => {
    it('a clean +50% serializes exactly as "50"', () => {
      const got = calculateTwrr({
        points: [p('2026-01-01', 100), p('2026-01-02', 150)],
        flows: [],
      });
      expect(got?.toString()).toBe('50');
    });

    it('the terminal-loss floor serializes exactly as "-100"', () => {
      const got = calculateTwrr({
        points: [p('2026-01-01', 10000), p('2026-01-02', -2000)],
        flows: [f('2026-01-01', 10000)],
      });
      expect(got?.toString()).toBe('-100');
    });
  });
});
