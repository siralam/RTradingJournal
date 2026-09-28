import type { QueryKey } from '@tanstack/react-query';
import { queryKeys } from '../../../hooks/queryKeys';
import type {
  BasketHistory,
  BenchmarkHistorySeries,
  NavHistory,
  PortfolioMetrics,
  Tag,
} from '../../../types';
import { Decimal, HUNDRED } from '../../../utils/decimal';
import { fixedPrefStore } from '../../dashboard/dashboardPrefs';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import { PERF_CHART_PREF_KEYS } from '../../dashboard/performance/usePerformanceChartState';
import { RETURN_METHOD_PREF_KEYS } from '../../dashboard/useReturnMethod';
import { sameKey } from './sampleQueryClient';

/**
 * Made-up data for the front page's dashboard preview. Nothing here is a
 * real account. The numbers only need to look like a healthy portfolio:
 * NAV about 512k USD, about +25% this year, about +150% since the start,
 * and 110% of NAV invested (so cash is slightly negative, like a margin
 * account).
 */

export const SAMPLE_CURRENCY = 'USD';

const NAV_END = new Decimal('512480.35');
/** Money put in over the years. P&L since inception = NAV − this. */
const CONTRIBUTIONS = new Decimal('205000');
const EXPOSURE = new Decimal('563728.39');

/** Today's summary, as `GET /portfolio/nav` would return it (parsed). */
export function sampleMetrics(now: Date = new Date()): PortfolioMetrics {
  return {
    nav: NAV_END,
    totalPnl: NAV_END.minus(CONTRIBUTIONS),
    xirr: new Decimal('38.42'),
    projectedAnnualReturn: new Decimal('31.06'),
    ytdReturn: new Decimal('25.37'),
    ytdReturnTwr: new Decimal('24.81'),
    ytdPnl: new Decimal('103712.58'),
    pnlSinceInceptionReturn: new Decimal('148.62'),
    pnlSinceInceptionReturnTwr: new Decimal('156.31'),
    dayPnl: new Decimal('3184.20'),
    dayPnlReturn: new Decimal('0.63'),
    inceptionDate: '2022-03-14',
    marketExposure: EXPOSURE,
    // A percent, like the API sends it (110.0 = 110% of NAV).
    exposurePercent: EXPOSURE.div(NAV_END).mul(HUNDRED),
    cashBalance: NAV_END.minus(EXPOSURE),
    hasTransactions: true,
    currentYear: now.getUTCFullYear(),
    fxRatesAsOf: null,
    fxRatesStale: false,
  };
}

// --- Chart lines ---------------------------------------------------------

/** How far back the made-up lines go: enough for the 1Y range + buffer. */
const HISTORY_DAYS = 400;
const YEAR_DAYS = 365;

/** Growth over the last year that each line is steered to hit. */
const ONE_YEAR_GROWTH = {
  portfolio: 1.3847,
  SPY: 1.1712,
  QQQ: 1.2236,
  basket: 1.5263,
} as const;
/** Price on the last day. Earlier prices follow from the line's shape. */
export const LAST_CLOSE: Record<string, Decimal> = {
  SPY: new Decimal('578.40'),
  QQQ: new Decimal('502.70'),
};

/**
 * Small seeded random numbers, so the lines have the same shape on every
 * visit. They are placed so that they always end today, so the dates move
 * along with the calendar.
 */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A bell-curve random number (mean 0, spread 1). */
function bellCurve(random: () => number): number {
  const u = 1 - random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

const isWeekend = (day: string) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
};

interface SampleLines {
  days: string[];
  /** Log of each line's level per day; only differences matter. */
  portfolio: number[];
  SPY: number[];
  QQQ: number[];
  /** The compared tag's basket (see `sampleBasketHistory`). */
  basket: number[];
}

const LINE_KEYS = ['portfolio', 'SPY', 'QQQ', 'basket'] as const;

/**
 * Daily lines for the portfolio, the two benchmarks and the tag basket,
 * ending on `lastDay`. All of them share one "market" move each weekday, so
 * they rise and fall together like real ones do. Weekends are flat. Each
 * line is then tilted so its last year grows by `ONE_YEAR_GROWTH`.
 */
function buildLines(lastDay: string): SampleLines {
  const random = seededRandom(20260927);
  // The basket has its own random numbers, so adding it did not change the
  // other lines.
  const basketRandom = seededRandom(20260928);
  const days: string[] = [];
  const lines = { portfolio: [0], SPY: [0], QQQ: [0], basket: [0] };
  for (let i = HISTORY_DAYS; i >= 0; i--) days.push(shiftDay(lastDay, -i));
  for (let i = 1; i < days.length; i++) {
    const quiet = isWeekend(days[i]);
    const market = quiet ? 0 : 0.0085 * bellCurve(random);
    const steps = {
      SPY: market,
      QQQ: quiet ? 0 : 1.2 * market + 0.004 * bellCurve(random),
      portfolio: quiet ? 0 : 1.3 * market + 0.006 * bellCurve(random),
      basket: quiet ? 0 : 1.6 * market + 0.009 * bellCurve(basketRandom),
    };
    for (const key of LINE_KEYS) {
      lines[key].push(lines[key][i - 1] + steps[key]);
    }
  }

  // Tilt: add the same small amount on every weekday so the last year's
  // growth lands exactly on the target.
  const last = days.length - 1;
  const yearStart = last - YEAR_DAYS;
  const weekdaysInYear = days
    .slice(yearStart + 1)
    .filter((day) => !isWeekend(day)).length;
  for (const key of LINE_KEYS) {
    const line = lines[key];
    const missing =
      Math.log(ONE_YEAR_GROWTH[key]) - (line[last] - line[yearStart]);
    const perDay = missing / weekdaysInYear;
    let tilt = 0;
    for (let i = 1; i < line.length; i++) {
      if (!isWeekend(days[i])) tilt += perDay;
      line[i] += tilt;
    }
  }
  return { days, ...lines };
}

let cached: SampleLines | null = null;
function linesEndingOn(lastDay: string): SampleLines {
  if (cached?.days[cached.days.length - 1] !== lastDay) {
    cached = buildLines(lastDay);
  }
  return cached;
}

/** Indexes of the days inside `[from, to]`. */
function daysBetween(lines: SampleLines, from: string, to: string): number[] {
  const picked: number[] = [];
  lines.days.forEach((day, i) => {
    if (day >= from && day <= to) picked.push(i);
  });
  return picked;
}

/**
 * `GET /portfolio/nav/history` for `[from, to]` (parsed). The lines always
 * end on today's NAV (the one on the cards); a window that ends earlier is a
 * slice of them.
 */
export function sampleNavHistory(from: string, to: string): NavHistory {
  const lines = linesEndingOn(to < todayUtcDay() ? todayUtcDay() : to);
  const lastLevel = lines.portfolio[lines.portfolio.length - 1];
  return {
    data: daysBetween(lines, from, to).map((i) => {
      // The line's shape is plain maths (floats); the money is Decimal.
      const nav = NAV_END.mul(
        Math.exp(lines.portfolio[i] - lastLevel).toFixed(8),
      ).toDecimalPlaces(2);
      return {
        date: lines.days[i],
        nav,
        // No money moved in or out in this window, so P&L moves with NAV.
        pnl: nav.minus(CONTRIBUTIONS),
      };
    }),
    pending: [],
  };
}

/** The share of the basket's value today that is money put in (the rest is profit). */
const BASKET_OPENED_SHARE = new Decimal('0.52');

/**
 * `GET /portfolio/nav/history?tag=` for `[from, to]` (parsed): a tag's gross
 * exposure, which ends on `exposureToday`, so it matches the exposure card.
 * No buys or sells in the window, so the opened total stays the same and
 * P&L moves with the exposure.
 */
export function sampleBasketHistory(
  from: string,
  to: string,
  exposureToday: Decimal,
): BasketHistory {
  const lines = linesEndingOn(to < todayUtcDay() ? todayUtcDay() : to);
  const lastLevel = lines.basket[lines.basket.length - 1];
  const opened = exposureToday.mul(BASKET_OPENED_SHARE).toDecimalPlaces(2);
  return {
    data: daysBetween(lines, from, to).map((i) => {
      const nav = exposureToday
        .mul(Math.exp(lines.basket[i] - lastLevel).toFixed(8))
        .toDecimalPlaces(2);
      return {
        date: lines.days[i],
        nav,
        pnl: nav.minus(opened),
        openedExposureToDate: opened,
      };
    }),
    pending: [],
  };
}

/** `GET /market/benchmark-history` for `[from, to]` (parsed). */
export function sampleBenchmarkHistory(
  symbols: readonly string[],
  from: string,
  to: string,
): BenchmarkHistorySeries[] {
  const lines = linesEndingOn(to < todayUtcDay() ? todayUtcDay() : to);
  return symbols
    .filter((symbol): symbol is 'SPY' | 'QQQ' => symbol in LAST_CLOSE)
    .map((symbol) => {
      const line = lines[symbol];
      const lastLevel = line[line.length - 1];
      return {
        symbol,
        // Markets close at weekends: those days have no price.
        points: daysBetween(lines, from, to)
          .filter((i) => !isWeekend(lines.days[i]))
          .map((i) => ({
            date: lines.days[i],
            close: LAST_CLOSE[symbol]
              .mul(Math.exp(line[i] - lastLevel).toFixed(8))
              .toDecimalPlaces(2),
          })),
      };
    });
}

/**
 * The pictures' fixed picks: one year against SPY and QQQ, money-weighted
 * returns. Written in the same format the chart and cards store them in.
 */
export const SAMPLE_DASHBOARD_PREFS = fixedPrefStore({
  [PERF_CHART_PREF_KEYS.range]: JSON.stringify({ timeframe: '1Y' }),
  [PERF_CHART_PREF_KEYS.benchmarks]: JSON.stringify(['SPY', 'QQQ']),
  [RETURN_METHOD_PREF_KEYS.ytd]: 'xirr',
  [RETURN_METHOD_PREF_KEYS.inception]: 'xirr',
});

/** How far back the pictures show the chart's tooltip. */
const TOOLTIP_DAYS_AGO = 45;

/**
 * The day whose details the pictures show on the chart, as if the pointer
 * rested there: about six weeks back, where the portfolio is well ahead of
 * both benchmarks. A weekend moves back to the Friday, so every line has a
 * price that day.
 */
export function sampleTooltipDay(): string {
  let day = shiftDay(todayUtcDay(), -TOOLTIP_DAYS_AGO);
  while (isWeekend(day)) day = shiftDay(day, -1);
  return day;
}

// --- Answers for the private query cache (sampleQueryClient.ts) ---------

const NO_TAGS: Tag[] = [];

/**
 * The sample answer for a dashboard query, or `undefined` for a query this
 * preview does not know. It reads the dates from the key itself, so any
 * window the chart asks for gets an answer, not only today's one-year range.
 */
export function sampleDashboardAnswer(key: QueryKey): unknown {
  if (sameKey(key, queryKeys.tags.all)) return NO_TAGS;
  const params = key[key.length - 1] as Record<string, unknown> | undefined;
  if (typeof params !== 'object' || params === null) return undefined;
  const { from, to } = params;
  if (typeof from !== 'string' || typeof to !== 'string') return undefined;
  if (sameKey(key, queryKeys.portfolio.navHistory({ from, to }))) {
    return sampleNavHistory(from, to);
  }
  const { symbols } = params;
  if (
    Array.isArray(symbols) &&
    symbols.every((s) => typeof s === 'string') &&
    sameKey(key, queryKeys.benchmarkHistory.byWindow({ symbols, from, to }))
  ) {
    return sampleBenchmarkHistory(symbols, from, to);
  }
  return undefined;
}
