import { describe, it, expect } from 'vitest';
import { Decimal } from '../../../utils/decimal';
import type { BenchmarkHistorySeries, NavHistoryPoint } from '../../../types';
import {
  buildPerformanceSeries,
  benchmarkPeriodReturn,
  dropEmptyBasketDays,
  portfolioPeriodReturn,
  withLiveTerminal,
} from './performanceSeries';

const D = (v: string | number) => new Decimal(v);

const nav = (date: string, navV: string | number, pnl: string | number) =>
  ({ date, nav: D(navV), pnl: D(pnl) }) satisfies NavHistoryPoint;

const bench = (
  symbol: string,
  points: Array<[string, string | number]>,
): BenchmarkHistorySeries => ({
  symbol,
  points: points.map(([date, close]) => ({ date, close: D(close) })),
});

const pcts = (rows: ReturnType<typeof buildPerformanceSeries>) =>
  rows.map((r) => r.portfolioPct.toFixed(6));

describe('buildPerformanceSeries — portfolio TWRR line', () => {
  it('equals plain NAV re-base when there are no external flows', () => {
    // Δpnl == ΔNAV every day ⇒ TWRR == nav/navStart − 1.
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 110, 10),
        nav('2026-01-03', 99, -1),
      ],
      [],
    );
    expect(pcts(rows)).toEqual(['0.000000', '0.100000', '-0.010000']);
  });

  it('does NOT count a deposit as performance (the raw-NAV re-base would)', () => {
    // Day 2: +10 P&L AND +100 deposit (NAV 100 → 210). Raw re-base would
    // claim +110%; TWRR must say +10%.
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 210, 10),
        nav('2026-01-03', 231, 31),
      ],
      [],
    );
    expect(rows[1].portfolioPct.toFixed(6)).toBe('0.100000');
    // Day 3 factor: 1 + 21/210 = 1.10 ⇒ cumulative 1.1 × 1.1 − 1 = 21%.
    expect(rows[2].portfolioPct.toFixed(6)).toBe('0.210000');
    // Tooltip P&L is Δpnl — flow-correct.
    expect(rows.map((r) => r.windowPnl.toFixed())).toEqual(['0', '10', '31']);
  });

  it('links across gap days (lenient — a missing day is not a 0)', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        // 01-02 is a gap (no row) — the 01-03 factor spans both days.
        nav('2026-01-03', 120, 20),
      ],
      [],
    );
    expect(pcts(rows)).toEqual(['0.000000', '0.200000']);
  });

  it('measures the wipe-out day, then resets the anchor at recovery (ADR-37)', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 0, -100), // total loss: factor 1 + (−100)/100 = 0
        nav('2026-01-03', 50, -100), // 50 deposited; prev NAV 0 ⇒ reset
        nav('2026-01-04', 55, -95), // +5 on a 50 base
      ],
      [],
    );
    expect(pcts(rows)).toEqual([
      '0.000000',
      '-1.000000',
      '0.000000',
      '0.100000',
    ]);
  });

  it('floors at −100% on a same-day loss exceeding the opening NAV and never sign-flips', () => {
    // Day 2: lose 150 on a 100 base while depositing 200 (NAV stays
    // positive). Raw factor = 1 − 150/100 = −0.5; the plot must clamp to
    // −100%, and a later +10% day must NOT flip the line positive.
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 150, -150),
        nav('2026-01-03', 165, -135),
      ],
      [],
    );
    expect(rows[1].portfolioPct.toFixed(6)).toBe('-1.000000');
    expect(rows[2].portfolioPct.toFixed(6)).toBe('-1.000000');
  });

  it('trims leading pre-inception zero rows and anchors windowPnl after them', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 0, 0),
        nav('2026-01-02', 0, 0),
        nav('2026-01-03', 1000, 0),
        nav('2026-01-04', 1050, 50),
      ],
      [],
    );
    expect(rows.map((r) => r.date)).toEqual(['2026-01-03', '2026-01-04']);
    expect(pcts(rows)).toEqual(['0.000000', '0.050000']);
  });

  it('returns no rows for an empty or all-pre-inception window', () => {
    expect(buildPerformanceSeries([], [])).toEqual([]);
    expect(buildPerformanceSeries([nav('2026-01-01', 0, 0)], [])).toEqual([]);
  });

  it('anchors on the first POSITIVE NAV (server TWRR rule), skipping a ≤0 opening', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', -20, -120), // negative opening NAV — not an anchor
        nav('2026-01-02', 100, -100),
        nav('2026-01-03', 110, -90),
      ],
      [],
    );
    expect(rows.map((r) => r.date)).toEqual(['2026-01-02', '2026-01-03']);
    expect(pcts(rows)).toEqual(['0.000000', '0.100000']);
    // windowPnl baselines on the last TRIMMED row (the prior close, ADR-01).
    expect(rows.map((r) => r.windowPnl.toFixed())).toEqual(['20', '30']);
  });

  it('keeps mid-window inception-day P&L in windowPnl (reconciles with ytdPnl)', () => {
    // YTD window anchored at Dec-31 but the portfolio incepted 3 Jan with
    // same-day realised P&L: deposit 970 + profit 30 → nav 1000, pnl 30.
    const rows = buildPerformanceSeries(
      [
        nav('2025-12-31', 0, 0), // pre-inception real-0 row (trimmed)
        nav('2026-01-03', 1000, 30),
        nav('2026-01-04', 1010, 40),
      ],
      [],
    );
    // Baseline = the trimmed Dec-31 row's pnl (0), so the inception day's
    // own P&L is measured — terminal windowPnl 40 ≡ ytdPnl, not 10.
    expect(rows.map((r) => r.windowPnl.toFixed())).toEqual(['30', '40']);
  });
});

describe('buildPerformanceSeries — per-day change (dayPnl / dayPct)', () => {
  it('is Δpnl vs the previous point with the TWRR sub-period % (flow-correct)', () => {
    // Day 2 has a +100 deposit alongside +10 P&L: the day % must be 10%
    // (Δpnl/prevNav), never the raw-NAV 110%.
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 210, 10),
        nav('2026-01-03', 231, 31),
      ],
      [],
    );
    // First row: no prior fact inside the window — null, not a fabricated 0.
    expect(rows[0].dayPnl).toBeNull();
    expect(rows[0].dayPct).toBeNull();
    expect(rows[1].dayPnl?.toFixed()).toBe('10');
    expect(rows[1].dayPct?.toFixed(6)).toBe('0.100000');
    expect(rows[2].dayPnl?.toFixed()).toBe('21');
    expect(rows[2].dayPct?.toFixed(6)).toBe('0.100000');
  });

  it('spans gap days — the change is "since the previous plotted point"', () => {
    const rows = buildPerformanceSeries(
      [nav('2026-01-01', 100, 0), nav('2026-01-03', 120, 20)],
      [],
    );
    expect(rows[1].dayPnl?.toFixed()).toBe('20');
    expect(rows[1].dayPct?.toFixed(6)).toBe('0.200000');
  });

  it('keeps the Δpnl fact across a reset day but yields no % (≤0 base)', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 100, 0),
        nav('2026-01-02', 0, -100), // wipe-out
        nav('2026-01-03', 50, -95), // 45 deposited + 5 profit on a 0 base
      ],
      [],
    );
    expect(rows[2].dayPnl?.toFixed()).toBe('5');
    expect(rows[2].dayPct).toBeNull();
  });

  it('measures the inception day against the trimmed prior row, % stays null', () => {
    const rows = buildPerformanceSeries(
      [
        nav('2025-12-31', 0, 0), // pre-inception real-0 row (trimmed)
        nav('2026-01-03', 1000, 30),
      ],
      [],
    );
    expect(rows[0].dayPnl?.toFixed()).toBe('30');
    expect(rows[0].dayPct).toBeNull();
  });

  it('has no day change at all for an untrimmed window anchor row', () => {
    const rows = buildPerformanceSeries([nav('2026-01-01', 100, 0)], []);
    expect(rows[0].dayPnl).toBeNull();
    expect(rows[0].dayPct).toBeNull();
  });
});

describe('buildPerformanceSeries — benchmark overlay', () => {
  const NAV3 = [
    nav('2026-01-03', 100, 0), // Saturday
    nav('2026-01-04', 101, 1),
    nav('2026-01-05', 102, 2),
  ];

  it('re-bases on the nearest-prior close before the window start (buffer fetch)', () => {
    const rows = buildPerformanceSeries(NAV3, [
      // Friday 01-02 close arrives from the pre-window buffer.
      bench('SPY', [
        ['2026-01-02', 200],
        ['2026-01-05', 210],
      ]),
    ]);
    // Sat + Sun carry Friday's close forward: 0% vs the 01-02 base.
    expect(rows[0].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[1].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.050000');
  });

  it('anchors on the NEAREST prior buffer close, not the earliest', () => {
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-01', 100], // older buffer close — must NOT be the base
        ['2026-01-02', 200], // nearest-prior to the 01-03 window start
        ['2026-01-05', 210],
      ]),
    ]);
    expect(rows[0].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.050000');
  });

  it('starts a late series at its own first close with null (not 0%) before it', () => {
    const rows = buildPerformanceSeries(NAV3, [
      bench('ETH', [
        ['2026-01-04', 50],
        ['2026-01-05', 55],
      ]),
    ]);
    expect(rows[0].benchmarkPct['ETH']).toBeNull();
    expect(rows[1].benchmarkPct['ETH']?.toFixed(6)).toBe('0.000000');
    expect(rows[2].benchmarkPct['ETH']?.toFixed(6)).toBe('0.100000');
  });

  it('keeps an entirely-missing series null throughout', () => {
    const rows = buildPerformanceSeries(NAV3, [bench('VTI', [])]);
    for (const row of rows) expect(row.benchmarkPct['VTI']).toBeNull();
    expect(benchmarkPeriodReturn(rows, 'VTI')).toBeNull();
  });

  it('ends the line at the last available close — no trailing carry-forward onto future rows', () => {
    // The server supplied no today-point for this series (e.g. a stale or
    // still-backfilling series, or a past `to`), so its last close is 01-04
    // while the portfolio runs through 01-05: the 01-05 row is a gap, NOT a
    // fabricated duplicate of 01-04. The legend still reads the endpoint %.
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-03', 200],
        ['2026-01-04', 210],
      ]),
    ]);
    expect(rows[0].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[1].benchmarkPct['SPY']?.toFixed(6)).toBe('0.050000');
    expect(rows[2].benchmarkPct['SPY']).toBeNull();
    expect(benchmarkPeriodReturn(rows, 'SPY')?.toFixed(6)).toBe('0.050000');
  });

  it('carries a server-supplied live today-point to the chart right edge (ADR-39)', () => {
    // The server appends a live close dated today (01-05) for a current series.
    // It must flow straight through the overlay: the 01-05 row is non-null and
    // reflects the live value, so the benchmark line reaches the same right
    // edge as the (live-NAV) portfolio line instead of ending at 01-04.
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-03', 200],
        ['2026-01-04', 210],
        ['2026-01-05', 220], // live today-point spliced server-side
      ]),
    ]);
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.100000');
    expect(benchmarkPeriodReturn(rows, 'SPY')?.toFixed(6)).toBe('0.100000');
  });

  it('stays flat through a weekend when the live today-point equals the last close (market closed)', () => {
    // Market closed: the live today-point (01-05) equals Friday's 01-03 close
    // (the reconciled last settled close), so the benchmark line is FLAT to
    // today while the portfolio line may still move (e.g. live crypto). 01-04
    // (Sun) carries 01-03 forward; 01-05 takes the equal live value → 0%.
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-03', 200],
        ['2026-01-05', 200], // live today-point == last settled close
      ]),
    ]);
    expect(rows[0].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[1].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
  });

  it('still carries a close across a MID-series gap (weekend proven by a later close)', () => {
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-03', 200],
        // 01-04 missing (holiday), 01-05 close exists → 01-04 carries 01-03.
        ['2026-01-05', 220],
      ]),
    ]);
    expect(rows[1].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.100000');
  });

  it('renders a broken mid-series zero close as a gap, not a −100% drop', () => {
    const rows = buildPerformanceSeries(NAV3, [
      bench('SPY', [
        ['2026-01-03', 200],
        ['2026-01-04', 0], // broken fact row
        ['2026-01-05', 210],
      ]),
    ]);
    expect(rows[0].benchmarkPct['SPY']?.toFixed(6)).toBe('0.000000');
    expect(rows[1].benchmarkPct['SPY']).toBeNull();
    expect(rows[2].benchmarkPct['SPY']?.toFixed(6)).toBe('0.050000');
  });
});

describe('withLiveTerminal', () => {
  const TODAY = '2026-06-12';
  const points = [
    nav('2026-06-11', 1000, 100),
    nav(TODAY, 1000, 100), // stored today = carry-forward duplicate
  ];

  it("replaces today's settled point with the live NAV and algebra-adjusted pnl", () => {
    const out = withLiveTerminal(points, TODAY, D(1050));
    expect(out).toHaveLength(2);
    expect(out[1].nav.toFixed()).toBe('1050');
    // pnl_live = pnl_stored + (liveNav − nav_stored) = 100 + 50.
    expect(out[1].pnl.toFixed()).toBe('150');
    // Yesterday untouched; input not mutated.
    expect(out[0].nav.toFixed()).toBe('1000');
    expect(points[1].nav.toFixed()).toBe('1000');
  });

  it('leaves the series untouched when the last point is not today (gap or past window)', () => {
    const past = [nav('2026-06-10', 1000, 100)];
    expect(withLiveTerminal(past, TODAY, D(1050))).toBe(past);
  });

  it('leaves the settled view untouched when live NAV is unavailable', () => {
    expect(withLiveTerminal(points, TODAY, null)).toBe(points);
    expect(withLiveTerminal([], TODAY, D(1050))).toEqual([]);
  });
});

describe('period-return helpers', () => {
  it('reads the last row, null on empty', () => {
    expect(portfolioPeriodReturn([])).toBeNull();
    const rows = buildPerformanceSeries(
      [nav('2026-01-01', 100, 0), nav('2026-01-02', 105, 5)],
      [bench('QQQ', [['2026-01-01', 400]])],
    );
    expect(portfolioPeriodReturn(rows)?.toFixed(2)).toBe('0.05');
    expect(benchmarkPeriodReturn(rows, 'QQQ')?.toFixed(2)).toBe('0.00');
    expect(benchmarkPeriodReturn(rows, 'SPY')).toBeNull();
  });
});

describe('buildPerformanceSeries — short basket (gross-exposure nav)', () => {
  it('charts a short basket POSITIVE when it gains (price fell)', () => {
    // The backend emits nav = gross exposure (≥0) so the chaining base never goes
    // negative: a short basket valued 1000 gross whose pnl rises to +200 (price
    // fell) chains to +20%, not −20%.
    const rows = buildPerformanceSeries(
      [nav('2026-01-01', 1000, 0), nav('2026-01-02', 800, 200)],
      [],
    );
    expect(portfolioPeriodReturn(rows)?.toFixed(2)).toBe('0.20');
  });

  it('chains a short basket across days as its gross base shrinks (price keeps falling)', () => {
    // Short 100→80→60 (gross 1000→800→600). Daily TWRR: +20% (100→80), then
    // +25% (80→60). Chained 1.2 × 1.25 − 1 = +50%. Exercises the gross
    // denominator EVOLVING across the window, which a single-day point can't.
    const rows = buildPerformanceSeries(
      [
        nav('2026-01-01', 1000, 0),
        nav('2026-01-02', 800, 200),
        nav('2026-01-03', 600, 400),
      ],
      [],
    );
    expect(rows[1].dayPct?.toFixed(4)).toBe('0.2000'); // 200/1000
    expect(rows[2].dayPct?.toFixed(4)).toBe('0.2500'); // 200/800
    expect(portfolioPeriodReturn(rows)?.toFixed(4)).toBe('0.5000');
  });
});

describe('dropEmptyBasketDays — tag-basket exit handling', () => {
  it('drops the trailing empty tail so a sold-out basket ends at the last held day', () => {
    const kept = dropEmptyBasketDays([
      nav('2026-01-01', 1000, 0),
      nav('2026-01-02', 1100, 100),
      // Basket fully sold on 01-03 → nav 0, realised pnl preserved as a const.
      nav('2026-01-03', 0, 100),
      nav('2026-01-04', 0, 100),
    ]);
    expect(kept.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-02']);
    // The line then ends at the last held day's return (no reset to flat 0%).
    expect(
      portfolioPeriodReturn(buildPerformanceSeries(kept, [])),
    ).not.toBeNull();
  });

  it('drops an INTERIOR empty gap (full exit then re-entry) so the line links across, not resets', () => {
    // Held +10% → fully sold (nav 0, pnl held) → re-bought at cost (nav 1000,
    // pnl unchanged). Without dropping the interior 0 the chain would hit the
    // zero-crossing reset and flatten to 0%, contradicting the tooltip P&L.
    const points = [
      nav('2026-01-01', 1000, 0),
      nav('2026-01-02', 1100, 100), // +10%
      nav('2026-01-03', 0, 100), // sold out (interior empty)
      nav('2026-01-04', 1000, 100), // re-bought at cost — pnl unchanged
      nav('2026-01-05', 1050, 150), // +5% on the new lot
    ];
    const kept = dropEmptyBasketDays(points);
    expect(kept.map((p) => p.date)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-04',
      '2026-01-05',
    ]);
    const rows = buildPerformanceSeries(kept, []);
    // Cumulative return is PRESERVED across the cash gap (1.10 × 1.05 − 1),
    // not reset to ~0% — the prior gain is not discarded.
    expect(portfolioPeriodReturn(rows)?.toFixed(4)).toBe('0.1550');
  });

  it('returns [] for an all-empty basket (e.g. all positions closed before the window)', () => {
    expect(
      dropEmptyBasketDays([nav('2026-01-01', 0, 50), nav('2026-01-02', 0, 50)]),
    ).toEqual([]);
  });

  it('is a no-op when the basket is held every day (identity, no copy)', () => {
    const pts = [nav('2026-01-01', 1000, 0), nav('2026-01-02', 1100, 100)];
    expect(dropEmptyBasketDays(pts)).toBe(pts);
  });

  it('keeps held SHORT days (gross-positive nav) and drops only truly-empty days', () => {
    // Gross-exposure nav (≥0) means a short or market-neutral day is gross > 0
    // → kept; only a held-nothing day (gross 0) is dropped. (Under the old
    // signed nav a short day was negative and would have been wrongly dropped.)
    const kept = dropEmptyBasketDays([
      nav('2026-01-01', 1000, 0), // short held
      nav('2026-01-02', 0, 50), // fully closed → truly empty
      nav('2026-01-03', 800, 200), // short re-held
    ]);
    expect(kept.map((p) => p.date)).toEqual(['2026-01-01', '2026-01-03']);
  });
});
