import {
  hashKey,
  QueryClient,
  type DefaultError,
  type DefaultedQueryObserverOptions,
  type QueryKey,
  type QueryObserverOptions,
} from '@tanstack/react-query';
import { queryKeys } from '../../../hooks/queryKeys';
import type {
  BenchmarkHistorySeries,
  NavHistory,
  PortfolioMetrics,
  Tag,
} from '../../../types';
import { Decimal, HUNDRED } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';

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
} as const;
/** Price on the last day. Earlier prices follow from the line's shape. */
const LAST_CLOSE: Record<string, Decimal> = {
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
}

/**
 * Daily lines for the portfolio and the two benchmarks, ending on `lastDay`.
 * All three share one "market" move each weekday, so they rise and fall
 * together like real ones do. Weekends are flat. Each line is then tilted so
 * its last year grows by `ONE_YEAR_GROWTH`.
 */
function buildLines(lastDay: string): SampleLines {
  const random = seededRandom(20260927);
  const days: string[] = [];
  const lines = { portfolio: [0], SPY: [0], QQQ: [0] };
  for (let i = HISTORY_DAYS; i >= 0; i--) days.push(shiftDay(lastDay, -i));
  for (let i = 1; i < days.length; i++) {
    const quiet = isWeekend(days[i]);
    const market = quiet ? 0 : 0.0085 * bellCurve(random);
    const steps = {
      SPY: market,
      QQQ: quiet ? 0 : 1.2 * market + 0.004 * bellCurve(random),
      portfolio: quiet ? 0 : 1.3 * market + 0.006 * bellCurve(random),
    };
    for (const key of ['portfolio', 'SPY', 'QQQ'] as const) {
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
  for (const key of ['portfolio', 'SPY', 'QQQ'] as const) {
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

// --- A private query cache ----------------------------------------------

const NO_TAGS: Tag[] = [];

const sameKey = (a: QueryKey, b: QueryKey) => hashKey(a) === hashKey(b);

/**
 * The sample answer for a dashboard query, or `undefined` for a query this
 * preview does not know. It reads the dates from the key itself, so any
 * window the chart asks for gets an answer, not only today's one-year range.
 */
function sampleAnswer(key: QueryKey): unknown {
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

/**
 * A query cache of its own for the preview, so the real dashboard hooks run
 * unchanged but never reach the server (the visitor is not signed in, and
 * the data is not theirs anyway).
 *
 * Every query in this cache gets two options, whatever its hook asked for:
 * - `initialData`: the sample answer, so it is drawn at once and (with
 *   `staleTime: Infinity`) never refetched;
 * - `queryFn`: the sample answer again, or an error for a query this preview
 *   does not know. The hook's own fetch function is never used, so a query
 *   added to the dashboard later shows its error state here instead of
 *   calling the API from the public page.
 */
class SampleQueryClient extends QueryClient {
  override defaultQueryOptions<
    TQueryFnData = unknown,
    TError = DefaultError,
    TData = TQueryFnData,
    TQueryData = TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam = never,
  >(
    options:
      | QueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey,
          TPageParam
        >
      | DefaultedQueryObserverOptions<
          TQueryFnData,
          TError,
          TData,
          TQueryData,
          TQueryKey
        >,
  ): DefaultedQueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryData,
    TQueryKey
  > {
    const defaulted = super.defaultQueryOptions(options);
    const key = defaulted.queryKey;
    // Both are the cached shape (what a fetch returns). TanStack types them
    // apart only for unusual setups, so one sample value serves both.
    return {
      ...defaulted,
      initialData: () => sampleAnswer(key) as TQueryData | undefined,
      queryFn: () => {
        const data = sampleAnswer(key) as TQueryFnData | undefined;
        if (data === undefined) {
          throw new Error(`No sample data for query ${hashKey(key)}`);
        }
        return data;
      },
    };
  }
}

export function createSampleQueryClient(): QueryClient {
  return new SampleQueryClient({
    defaultOptions: {
      queries: {
        staleTime: Infinity,
        gcTime: Infinity,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
      },
    },
  });
}
