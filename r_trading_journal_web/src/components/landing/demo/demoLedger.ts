import type {
  BasketHistory,
  BenchmarkHistorySeries,
  ClosedPosition,
  NavHistory,
  OpenPosition,
  PortfolioMetrics,
  PositionRecord,
} from '../../../types';
import { computeRValue } from '../../../utils/calculations';
import { Decimal, HUNDRED, ZERO } from '../../../utils/decimal';
import { shiftDay, todayUtcDay } from '../../dashboard/performance/chartWindow';
import {
  DEMO_BASE_CURRENCY,
  DEMO_BENCHMARKS,
  DEMO_DEPOSITS,
  DEMO_FX_RATES,
  DEMO_INSTRUMENTS,
  DEMO_POSITIONS,
  DEMO_R_PERCENTAGE,
  type DemoInstrumentId,
  type DemoPosition,
} from './demoAccount';
import { buildPricePath, isWeekend, type PricePath } from './demoPrices';

/**
 * The demo account worked out from `demoAccount.ts`, the way the server
 * would work out a real one: positions with their live numbers, the NAV and
 * its returns, and the daily series the charts ask for.
 *
 * The rules that keep every picture in agreement:
 * - A price on any day comes from its price path. A trade's price is on
 *   the path (it is one of the path's anchors), and so is today's price.
 * - NAV(day) = cash(day) + Σ held quantity × price(day) × FX.
 *   cash(day) = deposits − buys + sells, up to that day (a foreign trade
 *   is paid in USD at the fixed rate). P&L(day) = NAV(day) − deposits.
 * - A tag's basket (day): its value = Σ |tagged value|, its P&L = value −
 *   cost (+ what closed tagged trades made), its opened total = Σ cost of
 *   the tagged buys so far.
 */
/** One buy or sell of the demo account, as a broker's file would list it. */
export interface DemoTrade {
  /** When it was made (ISO time, UTC). */
  time: string;
  ticker: string;
  assetType: OpenPosition['assetType'];
  currency: string;
  side: 'BUY' | 'SELL';
  quantity: Decimal;
  price: Decimal;
}

export interface DemoAccount {
  /** The day the account was worked out for (UTC, `YYYY-MM-DD`). */
  today: string;
  baseCurrency: string;
  rPercentage: Decimal;
  /** 1R in the base currency, from today's NAV. */
  rValue: Decimal;
  /** USD value of one unit of each currency, as the tables take it. */
  fxRates: Record<string, number>;
  /** Open positions, as `GET /positions/open` would send them. */
  openPositions: OpenPosition[];
  /** Closed positions, newest first, as `GET /positions/closed` would. */
  closedPositions: ClosedPosition[];
  /** As `GET /portfolio/nav` would send it. */
  metrics: PortfolioMetrics;
  /** Every buy and sell up to today, oldest first. */
  trades: DemoTrade[];
  /** The close of `ticker` (e.g. 'NVDA', '7203.T', 'SPY') on `day`. */
  closeOn(ticker: string, day: string): Decimal;
  /** `GET /portfolio/nav/history`; a `to` after today stops at today. */
  navHistory(from: string, to: string): NavHistory;
  /** `GET /portfolio/nav/history?tag=`; same rule for `to`. */
  basketHistory(tagId: string, from: string, to: string): BasketHistory;
  /** `GET /market/benchmark-history`: weekday closes only. */
  benchmarkHistory(
    symbols: readonly string[],
    from: string,
    to: string,
  ): BenchmarkHistorySeries[];
}

/** A trade time on `day`, in the market's own hours (roughly). */
function tradeTime(day: string, currency: string): string {
  const hour =
    currency === 'JPY' || currency === 'HKD'
      ? '02:30'
      : currency === 'EUR'
        ? '09:30'
        : '14:30';
  return `${day}T${hour}:00.000Z`;
}

const YEAR_DAYS = 365;
const MS_PER_DAY = 86_400_000;
const yearsBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
  MS_PER_DAY /
  YEAR_DAYS;

/**
 * The yearly rate that makes these flows add up to nothing (Excel's
 * XIRR). Money paid in is negative, the end value positive.
 */
export function solveXirr(
  flows: ReadonlyArray<{ day: string; amount: number }>,
): number {
  const start = flows[0].day;
  const valueAt = (rate: number) =>
    flows.reduce(
      (sum, flow) =>
        sum + flow.amount / Math.pow(1 + rate, yearsBetween(start, flow.day)),
      0,
    );
  // The value falls as the rate rises, so halve the range until it is tiny.
  let low = -0.99;
  let high = 10;
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (valueAt(middle) > 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** A number as a Decimal percent, e.g. 0.3847 → 38.47 (6 decimals kept). */
const asPercent = (fraction: number) =>
  new Decimal((fraction * 100).toFixed(6));

const money = (value: Decimal) => value.toDecimalPlaces(2);

interface Resolved {
  spec: DemoPosition;
  ticker: string;
  name: string;
  currency: string;
  assetType: OpenPosition['assetType'];
  path: PricePath;
  quantity: Decimal;
  fx: Decimal;
  entryDay: string;
  entryPrice: Decimal;
  exitDay: string | null;
  exitPrice: Decimal | null;
  /** The buy's cost in USD. */
  costInBase: Decimal;
}

/** Work out the demo account as it stands on `today`. */
export function buildDemoAccount(today: string = todayUtcDay()): DemoAccount {
  const dayOf = (daysAgo: number) => shiftDay(today, -daysAgo);

  // One price path per instrument, through its own anchors and every
  // trade price.
  const paths = new Map<DemoInstrumentId, PricePath>();
  for (const [id, instrument] of Object.entries(DEMO_INSTRUMENTS) as Array<
    [DemoInstrumentId, (typeof DEMO_INSTRUMENTS)[DemoInstrumentId]]
  >) {
    const trades = DEMO_POSITIONS.filter((p) => p.instrument === id).flatMap(
      (p) => (p.exit ? [p.entry, p.exit] : [p.entry]),
    );
    paths.set(
      id,
      buildPricePath(
        {
          key: id,
          tradesAtWeekends: instrument.assetType === 'CRYPTO',
          beta: instrument.beta,
          noise: instrument.noise,
          anchors: [...instrument.anchors, ...trades],
        },
        today,
      ),
    );
  }
  const priceOn = (id: DemoInstrumentId, day: string) =>
    new Decimal(paths.get(id)!.priceOn(day).toFixed(2));
  const fxOf = (currency: string) => new Decimal(DEMO_FX_RATES[currency]);
  const closeOn = (ticker: string, day: string) => {
    const entry = Object.entries(DEMO_INSTRUMENTS).find(
      ([, instrument]) => instrument.ticker === ticker,
    );
    if (!entry) throw new Error(`No demo instrument ${ticker}`);
    return priceOn(entry[0] as DemoInstrumentId, day);
  };

  const positions: Resolved[] = DEMO_POSITIONS.map((spec) => {
    const instrument = DEMO_INSTRUMENTS[spec.instrument];
    const path = paths.get(spec.instrument)!;
    const quantity = new Decimal(spec.quantity);
    const fx = fxOf(instrument.currency);
    const entryPrice = new Decimal(spec.entry.price);
    return {
      spec,
      ticker: instrument.ticker,
      name: instrument.name,
      currency: instrument.currency,
      assetType: instrument.assetType,
      path,
      quantity,
      fx,
      // A trade on a day the market was shut moves back to its last open day.
      entryDay: path.tradingDayOnOrBefore(dayOf(spec.entry.daysAgo)),
      entryPrice,
      exitDay: spec.exit
        ? path.tradingDayOnOrBefore(dayOf(spec.exit.daysAgo))
        : null,
      exitPrice: spec.exit ? new Decimal(spec.exit.price) : null,
      costInBase: entryPrice.times(quantity).times(fx),
    };
  });
  const deposits = DEMO_DEPOSITS.map((d) => ({
    day: dayOf(d.daysAgo),
    amount: new Decimal(d.amount),
  })).sort((a, b) => a.day.localeCompare(b.day));
  const inceptionDay = deposits[0].day;

  const heldOn = (p: Resolved, day: string) =>
    p.entryDay <= day && (p.exitDay === null || p.exitDay > day);
  const valueOn = (p: Resolved, day: string) =>
    p.quantity.times(priceOn(p.spec.instrument, day)).times(p.fx);

  // --- The whole account, on one day (remembered per day) -------------------
  const days = new Map<
    string,
    { nav: Decimal; paidIn: Decimal; cash: Decimal; exposure: Decimal }
  >();
  const accountOn = (day: string) => {
    let known = days.get(day);
    if (known) return known;
    let paidIn = ZERO;
    for (const d of deposits) if (d.day <= day) paidIn = paidIn.plus(d.amount);
    let cash = paidIn;
    let exposure = ZERO;
    for (const p of positions) {
      if (p.entryDay <= day) cash = cash.minus(p.costInBase);
      if (p.exitDay !== null && p.exitDay <= day) {
        cash = cash.plus(p.exitPrice!.times(p.quantity).times(p.fx));
      }
      if (heldOn(p, day)) exposure = exposure.plus(valueOn(p, day));
    }
    known = { nav: cash.plus(exposure), paidIn, cash, exposure };
    days.set(day, known);
    return known;
  };

  // --- Today ---------------------------------------------------------------
  const now = accountOn(today);
  const nav = money(now.nav);
  const rPercentage = new Decimal(DEMO_R_PERCENTAGE);
  const rValue = computeRValue(nav, rPercentage);

  /** The close before today's price, for the day's change. */
  const previousCloseDay = (p: Resolved) =>
    p.assetType === 'CRYPTO'
      ? shiftDay(today, -1)
      : p.path.tradingDayOnOrBefore(
          shiftDay(p.path.tradingDayOnOrBefore(today), -1),
        );

  const record = (p: Resolved): PositionRecord => ({
    id: p.spec.id,
    portfolioId: 'demo',
    ticker: p.ticker,
    assetType: p.assetType,
    exchange: '',
    currency: p.currency,
    entryDate: tradeTime(p.entryDay, p.currency),
    exitDate: p.exitDay && tradeTime(p.exitDay, p.currency),
    initialStopLoss:
      p.spec.initialStop !== null ? new Decimal(p.spec.initialStop) : null,
    currentStopLoss:
      p.spec.currentStop !== null ? new Decimal(p.spec.currentStop) : null,
    tags: [...p.spec.tags],
    remarks: null,
    cryptoAssetId: null,
    exchangeId: null,
    canonicalSymbol: p.assetType === 'STOCK' ? p.ticker : null,
    customName: null,
    manualPrice: null,
    manualPriceUpdatedAt: null,
    benchmark: p.spec.benchmark ?? null,
    targetNavPercent: null,
    createdAt: tradeTime(p.entryDay, p.currency),
  });

  const openPositions: OpenPosition[] = positions
    .filter((p) => heldOn(p, today))
    .map((p) => {
      const price = priceOn(p.spec.instrument, today);
      const before = priceOn(p.spec.instrument, previousCloseDay(p));
      const value = price.times(p.quantity);
      const valueInBase = value.times(p.fx);
      const cost = p.entryPrice.times(p.quantity);
      const pnl = value.minus(cost);
      const stopRisk = (from: Decimal, stop: string | null) =>
        stop === null
          ? null
          : from.minus(stop).times(p.quantity).times(p.fx).div(rValue);
      const benchmark = p.spec.benchmark;
      return {
        ...record(p),
        assetName: p.name,
        quantity: p.quantity,
        initialEntry: p.entryPrice,
        avgEntry: p.entryPrice,
        currentPrice: price,
        // The crypto price feed gives only a percentage, no money change.
        change: p.assetType === 'CRYPTO' ? null : price.minus(before),
        changePercent: price.div(before).minus(1),
        marketValue: value,
        marketValueInBase: valueInBase,
        totalPnl: pnl,
        unrealisedPnl: pnl,
        // One buy, nothing sold yet: a real zero.
        realisedPnl: ZERO,
        lifetimeCostBasis: cost,
        percentOfNav: valueInBase.div(nav).times(HUNDRED),
        // Like the server: with no current stop yet, the first stop counts.
        riskInR: stopRisk(price, p.spec.currentStop ?? p.spec.initialStop),
        positionSizeInR: stopRisk(p.entryPrice, p.spec.initialStop),
        isOpen: true,
        lastTransactionDate: tradeTime(p.entryDay, p.currency),
        benchmarkPriceAtEntry: benchmark
          ? priceOn(benchmark, p.entryDay)
          : null,
        benchmarkPriceAtWindowEnd: benchmark ? priceOn(benchmark, today) : null,
      };
    })
    // Newest trade first, as the server sorts them.
    .sort((a, b) =>
      b.lastTransactionDate!.localeCompare(a.lastTransactionDate!),
    );

  const closedPositions: ClosedPosition[] = positions
    .filter((p) => p.exitDay !== null && p.exitDay <= today)
    .sort((a, b) => b.exitDay!.localeCompare(a.exitDay!))
    .map((p) => ({
      ...record(p),
      assetName: p.name,
      lastTransactionDate: tradeTime(p.exitDay!, p.currency),
      realisedPnl: p.exitPrice!.minus(p.entryPrice).times(p.quantity),
      avgEntryPrice: p.entryPrice,
      avgExitPrice: p.exitPrice,
      openedQuantity: p.quantity,
    }));

  // --- Returns -------------------------------------------------------------
  const year = Number(today.slice(0, 4));
  const priorYearEnd = `${year - 1}-12-31`;
  if (deposits.some((d) => d.day > priorYearEnd)) {
    // The YTD rules below assume no money came in this year.
    throw new Error('Demo deposits must all be before this year');
  }
  const yearStartNav = money(accountOn(priorYearEnd).nav);
  const ytdReturn = nav.div(yearStartNav).minus(1).times(HUNDRED);

  const navNumber = now.nav.toNumber();
  const flows = [
    ...deposits.map((d) => ({ day: d.day, amount: -d.amount.toNumber() })),
    { day: today, amount: navNumber },
  ];
  const xirr = solveXirr(flows);
  const projected = solveXirr([
    ...flows.slice(0, -1),
    { day: `${year}-12-31`, amount: navNumber },
  ]);
  // Time-weighted: the growth between deposits, multiplied together (a
  // deposit is money in, not a gain).
  let twrGrowth = 1;
  deposits.forEach((d, i) => {
    const next = deposits[i + 1];
    const end = next ? accountOn(next.day).nav.minus(next.amount) : now.nav;
    twrGrowth *= end.div(accountOn(d.day).nav).toNumber();
  });

  // Like the server (ADR-79): today's NAV against the previous CALENDAR
  // day's close. No money came in today, so there is no flow to take off.
  const previousNav = money(accountOn(shiftDay(today, -1)).nav);
  const dayPnl = nav.minus(previousNav);

  const exposure = money(now.exposure);
  const metrics: PortfolioMetrics = {
    nav,
    totalPnl: money(now.nav.minus(now.paidIn)),
    xirr: asPercent(xirr),
    projectedAnnualReturn: asPercent(projected),
    ytdReturn,
    // No money came in or out this year, so both methods agree.
    ytdReturnTwr: ytdReturn,
    ytdPnl: nav.minus(yearStartNav),
    // Method A: the yearly rate, turned back into the whole period's return.
    pnlSinceInceptionReturn: asPercent(
      Math.pow(1 + xirr, yearsBetween(inceptionDay, today)) - 1,
    ),
    pnlSinceInceptionReturnTwr: asPercent(twrGrowth - 1),
    dayPnl,
    dayPnlReturn: previousNav.gt(0)
      ? dayPnl.div(previousNav).times(HUNDRED)
      : null,
    inceptionDate: inceptionDay,
    marketExposure: exposure,
    exposurePercent: exposure.div(nav).times(HUNDRED),
    cashBalance: money(now.cash),
    hasTransactions: true,
    currentYear: year,
    fxRatesAsOf: null,
    fxRatesStale: false,
  };

  // --- Daily series --------------------------------------------------------
  const daysIn = (from: string, to: string) => {
    const list: string[] = [];
    const last = to < today ? to : today;
    for (
      let d = from < inceptionDay ? inceptionDay : from;
      d <= last;
      d = shiftDay(d, 1)
    ) {
      list.push(d);
    }
    return list;
  };

  const navHistory = (from: string, to: string): NavHistory => ({
    data: daysIn(from, to).map((day) => {
      const { nav: value, paidIn } = accountOn(day);
      const rounded = money(value);
      return { date: day, nav: rounded, pnl: rounded.minus(paidIn) };
    }),
    pending: [],
  });

  const basketHistory = (
    tagId: string,
    from: string,
    to: string,
  ): BasketHistory => {
    const tagged = positions.filter((p) =>
      (p.spec.tags as readonly string[]).includes(tagId),
    );
    return {
      data: daysIn(from, to).map((day) => {
        let value = ZERO;
        let pnl = ZERO;
        let opened = ZERO;
        for (const p of tagged) {
          if (p.entryDay > day) continue;
          opened = opened.plus(p.costInBase);
          if (heldOn(p, day)) {
            const held = valueOn(p, day);
            value = value.plus(held.abs());
            pnl = pnl.plus(held.minus(p.costInBase));
          } else {
            pnl = pnl.plus(
              p.exitPrice!.times(p.quantity).times(p.fx).minus(p.costInBase),
            );
          }
        }
        return {
          date: day,
          nav: money(value),
          pnl: money(pnl),
          openedExposureToDate: money(opened),
        };
      }),
      pending: [],
    };
  };

  const benchmarkHistory = (
    symbols: readonly string[],
    from: string,
    to: string,
  ): BenchmarkHistorySeries[] =>
    DEMO_BENCHMARKS.filter((symbol) => symbols.includes(symbol)).map(
      (symbol) => {
        const points: BenchmarkHistorySeries['points'] = [];
        const last = to < today ? to : today;
        for (let d = from; d <= last; d = shiftDay(d, 1)) {
          // Funds do not trade at weekends: those days have no close.
          if (!isWeekend(d))
            points.push({ date: d, close: priceOn(symbol, d) });
        }
        return { symbol, points };
      },
    );

  const trades: DemoTrade[] = positions
    .flatMap((p) => {
      const trade = (side: DemoTrade['side'], day: string, price: Decimal) => ({
        time: tradeTime(day, p.currency),
        ticker: p.ticker,
        assetType: p.assetType,
        currency: p.currency,
        side,
        quantity: p.quantity,
        price,
      });
      const buy = trade('BUY', p.entryDay, p.entryPrice);
      return p.exitDay === null
        ? [buy]
        : [buy, trade('SELL', p.exitDay, p.exitPrice!)];
    })
    .sort((a, b) => a.time.localeCompare(b.time));

  const fxRates: Record<string, number> = {};
  for (const [currency, rate] of Object.entries(DEMO_FX_RATES)) {
    if (currency !== DEMO_BASE_CURRENCY) fxRates[currency] = Number(rate);
  }

  return {
    today,
    baseCurrency: DEMO_BASE_CURRENCY,
    rPercentage,
    rValue,
    fxRates,
    openPositions,
    closedPositions,
    metrics,
    trades,
    closeOn,
    navHistory,
    basketHistory,
    benchmarkHistory,
  };
}

let account: DemoAccount | null = null;

/**
 * The demo account, worked out once and then shared by every picture.
 * It is worked out again when the (UTC) day changes, so a tab left open
 * past midnight agrees with the charts, which count from today.
 */
export function getDemoAccount(): DemoAccount {
  const today = todayUtcDay();
  if (account?.today !== today) account = buildDemoAccount(today);
  return account;
}

/** Tests only: forget the account, so the next call works it out again. */
export function resetDemoAccountForTests(): void {
  account = null;
}

/**
 * The positions with these ids, in this order. A missing id is a bug in a
 * picture, so it throws rather than draw a shorter list.
 */
export function pickById<T extends { id: string }>(
  list: readonly T[],
  ids: readonly string[],
): T[] {
  return ids.map((id) => {
    const found = list.find((item) => item.id === id);
    if (!found) throw new Error(`No demo position ${id}`);
    return found;
  });
}
