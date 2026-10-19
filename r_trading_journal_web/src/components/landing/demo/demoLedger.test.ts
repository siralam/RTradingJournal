import { describe, it, expect } from 'vitest';
import { closedReturnR } from '../../../utils/calculations';
import { Decimal, ZERO } from '../../../utils/decimal';
import { shiftDay } from '../../dashboard/performance/chartWindow';
import {
  buildPerformanceSeries,
  withLiveTerminal,
} from '../../dashboard/performance/performanceSeries';
import { computeTagExposure } from '../../dashboard/tagExposure';
import {
  DEMO_BASE_CURRENCY,
  DEMO_DEPOSITS,
  DEMO_FX_RATES,
  DEMO_POSITIONS,
} from './demoAccount';
import { buildDemoAccount, solveXirr } from './demoLedger';
import { demoTags } from './demoTags';
import { isWeekend } from './demoPrices';

// Seven days in a row (every weekday, and a weekend), plus the turn of the
// year, when the YTD start changes.
const DAYS = [
  '2026-09-28',
  '2026-09-29',
  '2026-09-30',
  '2026-10-01',
  '2026-10-02',
  '2026-10-03',
  '2026-10-04',
  '2026-12-31',
  '2027-01-01',
  '2027-01-04',
];

const AI = 'demo-tag-ai';
const sum = (values: Decimal[]) => values.reduce((a, b) => a.plus(b), ZERO);

/** The day the pictures pin the chart tooltip to (see the previews). */
function pinnedDay(today: string) {
  let day = shiftDay(today, -45);
  while (isWeekend(day)) day = shiftDay(day, -1);
  return day;
}

describe.each(DAYS)('the demo account on %s', (today) => {
  const account = buildDemoAccount(today);
  const { metrics, openPositions } = account;
  const yearAgo = shiftDay(today, -365);

  it('adds up: NAV = open positions + cash, and % of NAV against that NAV', () => {
    const exposure = sum(openPositions.map((p) => p.marketValueInBase!));
    expect(
      metrics.nav.minus(exposure.plus(metrics.cashBalance)).abs().lte('0.01'),
    ).toBe(true);
    expect(metrics.marketExposure.minus(exposure).abs().lte('0.01')).toBe(true);
    const percent = sum(openPositions.map((p) => p.percentOfNav!));
    expect(percent.minus(metrics.exposurePercent).abs().lte('0.0001')).toBe(
      true,
    );
    expect(metrics.totalPnl.toFixed(2)).toBe(
      metrics.nav
        .minus(sum(DEMO_DEPOSITS.map((d) => new Decimal(d.amount))))
        .toFixed(2),
    );
  });

  it("ends the NAV history on today's NAV, and stops at today", () => {
    const history = account.navHistory(yearAgo, shiftDay(today, 3)).data;
    const last = history[history.length - 1];
    expect(last.date).toBe(today);
    expect(last.nav.toFixed(2)).toBe(metrics.nav.toFixed(2));
    expect(last.pnl.toFixed(2)).toBe(metrics.totalPnl.toFixed(2));
  });

  it('prices one ticker the same everywhere and keeps trade prices', () => {
    const nvda = openPositions.filter((p) => p.ticker === 'NVDA');
    expect(nvda).toHaveLength(3);
    expect(new Set(nvda.map((p) => p.currentPrice!.toFixed(2))).size).toBe(1);
    for (const position of openPositions) {
      const spec = DEMO_POSITIONS.find((s) => s.id === position.id)!;
      expect(position.avgEntry.toString()).toBe(
        new Decimal(spec.entry.price).toString(),
      );
      expect(
        isWeekend(position.entryDate.slice(0, 10)) &&
          position.assetType !== 'CRYPTO',
      ).toBe(false);
    }
    // The crypto feed gives no money change.
    for (const p of openPositions.filter((q) => q.assetType === 'CRYPTO')) {
      expect(p.change).toBeNull();
      expect(p.changePercent).not.toBeNull();
    }
  });

  it('lists every trade once, oldest first, as the positions show them', () => {
    const { trades, closedPositions } = account;
    const sells = DEMO_POSITIONS.filter((p) => p.exit).length;
    expect(trades).toHaveLength(DEMO_POSITIONS.length + sells);
    const times = trades.map((t) => t.time);
    expect(times).toEqual([...times].sort());
    for (const p of openPositions) {
      const buy = trades.filter(
        (t) => t.side === 'BUY' && t.time === p.entryDate,
      );
      expect(
        buy.some(
          (t) =>
            t.ticker === p.ticker &&
            t.quantity.eq(p.quantity) &&
            t.price.eq(p.avgEntry),
        ),
      ).toBe(true);
    }
    for (const p of closedPositions) {
      expect(
        trades.some(
          (t) =>
            t.side === 'SELL' &&
            t.ticker === p.ticker &&
            t.time === p.lastTransactionDate &&
            t.price.eq(p.avgExitPrice!),
        ),
      ).toBe(true);
    }
    // The trades and the deposits make exactly the account's cash.
    const deposits = sum(DEMO_DEPOSITS.map((d) => new Decimal(d.amount)));
    const tradeCash = sum(
      trades.map((t) =>
        t.quantity
          .times(t.price)
          .times(DEMO_FX_RATES[t.currency])
          .times(t.side === 'BUY' ? -1 : 1),
      ),
    );
    expect(deposits.plus(tradeCash).toFixed(2)).toBe(
      metrics.cashBalance.toFixed(2),
    );
  });

  it("matches the tag card's total with the tag basket's today row", () => {
    const rows = computeTagExposure(
      openPositions,
      demoTags((k) => k),
    )!;
    const aiRow = rows.find((r) => r.tag.id === AI)!;
    expect(rows[0].tag.id).toBe(AI);
    const basket = account.basketHistory(AI, yearAgo, today).data;
    expect(basket[basket.length - 1].nav.toFixed(2)).toBe(
      aiRow.value.toDecimalPlaces(2).toFixed(2),
    );
    // No tagged trade was closed, so P&L is value minus money put in.
    for (const row of basket) {
      expect(row.pnl.toFixed(2)).toBe(
        row.nav.minus(row.openedExposureToDate).toFixed(2),
      );
    }
  });

  it('tells the story: sizes in R and the one-year race', () => {
    const size = (id: string) =>
      openPositions.find((p) => p.id === id)!.positionSizeInR!.toNumber();
    expect(size('demo-nvda-swing')).toBeCloseTo(1, 1);
    expect(size('demo-btc')).toBeCloseTo(1.2, 1);
    const toyota = account.closedPositions.find((p) => p.id === 'demo-toyota')!;
    expect(
      closedReturnR(
        toyota,
        account.baseCurrency,
        account.fxRates,
        account.rValue,
      )!.toNumber(),
    ).toBeCloseTo(-1, 1);
    expect(metrics.nav.toNumber()).toBeGreaterThan(480_000);
    expect(metrics.nav.toNumber()).toBeLessThan(545_000);

    // The chart's own maths, on the pictures' pinned day: the portfolio is
    // ahead of both ETFs, and the tag line is drawn.
    const nav = account.navHistory(yearAgo, today).data;
    const bench = account.benchmarkHistory(
      ['SPY', 'QQQ'],
      shiftDay(yearAgo, -7),
      today,
    );
    const basket = account
      .basketHistory(AI, yearAgo, today)
      .data.filter((p) => p.date !== today);
    const rows = buildPerformanceSeries(
      withLiveTerminal(nav, today, metrics.nav),
      bench,
      basket,
    );
    const pinned = rows.find((r) => r.date === pinnedDay(today))!;
    expect(pinned.portfolioPct.gt(pinned.benchmarkPct.SPY!)).toBe(true);
    expect(pinned.portfolioPct.gt(pinned.benchmarkPct.QQQ!)).toBe(true);
    expect(pinned.basket).not.toBeNull();
    const oneYear = rows[rows.length - 1].portfolioPct.toNumber();
    expect(oneYear).toBeGreaterThan(0.3);
    expect(oneYear).toBeLessThan(0.45);
  });

  it('works out the returns by their own definitions', () => {
    const inception = metrics.inceptionDate!;
    const years = (from: string, to: string) =>
      (Date.parse(to) - Date.parse(from)) / 86_400_000 / 365;
    const flows = DEMO_DEPOSITS.map((d) => ({
      day: shiftDay(today, -d.daysAgo),
      amount: -Number(d.amount),
    }));
    const valueAt = (rate: number, end: string) =>
      [...flows, { day: end, amount: metrics.nav.toNumber() }].reduce(
        (total, f) =>
          total + f.amount / Math.pow(1 + rate, years(inception, f.day)),
        0,
      );
    // XIRR: the flows add up to about nothing at that rate (within $1).
    const xirr = metrics.xirr!.toNumber() / 100;
    expect(Math.abs(valueAt(xirr, today))).toBeLessThan(1);
    const projected = metrics.projectedAnnualReturn!.toNumber() / 100;
    expect(
      Math.abs(valueAt(projected, `${metrics.currentYear}-12-31`)),
    ).toBeLessThan(1);
    // Method A: the yearly rate turned back into the whole period.
    expect(metrics.pnlSinceInceptionReturn!.toNumber()).toBeCloseTo(
      (Math.pow(1 + xirr, years(inception, today)) - 1) * 100,
      3,
    );
    // YTD and the day's P&L, against the NAV history's own rows.
    const priorYearEnd = `${metrics.currentYear - 1}-12-31`;
    const yesterday = shiftDay(today, -1);
    const rows = account.navHistory(priorYearEnd, today).data;
    const navOn = (day: string) => rows.find((r) => r.date === day)!.nav;
    expect(metrics.ytdPnl.toFixed(2)).toBe(
      metrics.nav.minus(navOn(priorYearEnd)).toFixed(2),
    );
    expect(metrics.dayPnl!.toFixed(2)).toBe(
      metrics.nav.minus(navOn(yesterday)).toFixed(2),
    );
    expect(metrics.dayPnlReturn!.toFixed(6)).toBe(
      metrics.dayPnl!.div(navOn(yesterday)).times(100).toFixed(6),
    );
  });

  it("values the tag basket's yesterday row at yesterday's closes", () => {
    const yesterday = shiftDay(today, -1);
    const basket = account.basketHistory(
      AI,
      shiftDay(today, -5),
      shiftDay(today, 3),
    ).data;
    expect(basket[basket.length - 1].date).toBe(today);
    const row = basket.find((r) => r.date === yesterday)!;
    const expected = sum(
      openPositions
        .filter(
          (p) => p.tags.includes(AI) && p.entryDate.slice(0, 10) <= yesterday,
        )
        .map((p) => p.quantity.times(account.closeOn(p.ticker, yesterday))),
    );
    expect(row.nav.toFixed(2)).toBe(expected.toFixed(2));
  });

  it('gives benchmarks weekday closes only, up to today', () => {
    for (const s of account.benchmarkHistory(
      ['SPY', 'QQQ'],
      yearAgo,
      shiftDay(today, 3),
    )) {
      expect(s.points[s.points.length - 1].date <= today).toBe(true);
    }
    for (const series of account.benchmarkHistory(
      ['SPY', 'QQQ'],
      yearAgo,
      today,
    )) {
      expect(series.points.some((p) => isWeekend(p.date))).toBe(false);
    }
  });

  it('agrees on both YTD methods (no money came in this year)', () => {
    expect(metrics.ytdReturn!.toString()).toBe(
      metrics.ytdReturnTwr!.toString(),
    );
    expect(metrics.currentYear).toBe(Number(today.slice(0, 4)));
  });
});

describe('the time-weighted return since inception', () => {
  it.each(['2026-09-28', '2026-10-03'])(
    'equals the daily chain of the NAV history on %s',
    (today) => {
      const account = buildDemoAccount(today);
      const rows = account.navHistory('2000-01-01', today).data;
      let growth = 1;
      for (let i = 1; i < rows.length; i++) {
        // P&L moves are gains; a deposit moves NAV but not P&L.
        growth *=
          1 +
          rows[i].pnl
            .minus(rows[i - 1].pnl)
            .div(rows[i - 1].nav)
            .toNumber();
      }
      expect(
        account.metrics.pnlSinceInceptionReturnTwr!.toNumber(),
      ).toBeCloseTo((growth - 1) * 100, 1);
    },
  );
});

describe('the demo FX rates', () => {
  it('value the base currency at 1', () => {
    expect(DEMO_FX_RATES[DEMO_BASE_CURRENCY]).toBe('1');
  });
});

describe('solveXirr', () => {
  it('finds the yearly rate that makes the flows add up to nothing', () => {
    expect(
      solveXirr([
        { day: '2025-01-01', amount: -1000 },
        { day: '2026-01-01', amount: 1100 },
      ]),
    ).toBeCloseTo(0.1, 6);
  });
});
