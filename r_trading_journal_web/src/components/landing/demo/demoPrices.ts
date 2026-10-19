import { shiftDay } from '../../dashboard/performance/chartWindow';

/**
 * Made-up daily prices for the front page's demo account.
 *
 * A price path is a random walk that is bent to pass through a few fixed
 * prices (its "anchors", such as a trade's entry price and today's price).
 * Everything else about a price follows from that walk.
 *
 * The random move of a day is worked out from the calendar date itself,
 * not from a running random stream. So a date always gets the same move,
 * and the lines keep the same shape from one visit to the next (the
 * anchors are counted back from today, so they slide one day each day).
 *
 * Paths are plain numbers (floats): they only draw lines. Money is made
 * into Decimal only when the account hands it out.
 */

/** A fixed price on a day, counted back from today. */
export interface PriceAnchor {
  daysAgo: number;
  price: string;
}

export interface PathSpec {
  /** Names the path's own random moves; any fixed text works. */
  key: string;
  /** Crypto trades every day; a stock or fund only on weekdays. */
  tradesAtWeekends: boolean;
  /** How strongly it follows the shared market move (1 = like SPY). */
  beta: number;
  /** Its own daily move on top of the market's (spread of the bell curve). */
  noise: number;
  anchors: readonly PriceAnchor[];
}

/** A daily price path from its first anchor day to today. */
export interface PricePath {
  firstDay: string;
  lastDay: string;
  /**
   * The price on `day`. Before the first anchor it is the first anchor's
   * price; after today it is today's price.
   */
  priceOn(day: string): number;
  /** The last day at or before `day` on which it traded. */
  tradingDayOnOrBefore(day: string): string;
}

/** Spread of the shared daily market move. */
const MARKET_NOISE = 0.0085;

/**
 * Stocks trade on weekdays. Market holidays are left out on purpose (a
 * holiday calendar per market is a lot for a demo): on those days the demo
 * prices still move.
 */
export const isWeekend = (day: string) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6;
};

/** FNV-1a: turns text into a 32-bit number. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A number in (0, 1] made from `text`, the same for the same text. */
function uniform(text: string): number {
  let t = (hash(text) + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (((t ^ (t >>> 14)) >>> 0) + 1) / 4294967297;
}

/** A bell-curve number (mean 0, spread 1) made from `text`. */
function bellCurve(text: string): number {
  return (
    Math.sqrt(-2 * Math.log(uniform(`${text}:a`))) *
    Math.cos(2 * Math.PI * uniform(`${text}:b`))
  );
}

const marketMoves = new Map<string, number>();
/** The market's move on a weekday (the same for every path). */
function marketMove(day: string): number {
  let move = marketMoves.get(day);
  if (move === undefined) {
    move = MARKET_NOISE * bellCurve(`market:${day}`);
    marketMoves.set(day, move);
  }
  return move;
}

/**
 * Build a path ending on `today`. A stock anchor that falls on a weekend
 * moves back to the Friday (the last close before it). Two anchors on the
 * same trading day must agree; otherwise the data is wrong and it throws.
 */
export function buildPricePath(spec: PathSpec, today: string): PricePath {
  if (spec.anchors.length === 0) {
    throw new Error(`Price path ${spec.key} has no anchors`);
  }
  const trades = (day: string) => spec.tradesAtWeekends || !isWeekend(day);
  const onOrBefore = (day: string) => {
    let d = day;
    while (!trades(d)) d = shiftDay(d, -1);
    return d;
  };

  const oldest = Math.max(...spec.anchors.map((a) => a.daysAgo));
  const firstDay = onOrBefore(shiftDay(today, -oldest));
  const days: string[] = [];
  for (let d = firstDay; d <= today; d = shiftDay(d, 1)) days.push(d);
  const index = new Map(days.map((day, i) => [day, i]));

  // The random walk, in log price. Days it does not trade stay flat.
  const walk = [0];
  for (let i = 1; i < days.length; i++) {
    const day = days[i];
    let step = 0;
    if (trades(day)) {
      const market = isWeekend(day) ? 0 : spec.beta * marketMove(day);
      step = market + spec.noise * bellCurve(`${spec.key}:${day}`);
    }
    walk.push(walk[i - 1] + step);
  }

  // Anchors as (index, log price), oldest first, one per trading day.
  const byIndex = new Map<number, number>();
  for (const anchor of spec.anchors) {
    const i = index.get(onOrBefore(shiftDay(today, -anchor.daysAgo)))!;
    const level = Math.log(Number(anchor.price));
    const known = byIndex.get(i);
    if (known !== undefined && Math.abs(known - level) > 1e-12) {
      throw new Error(`Price path ${spec.key}: two prices on ${days[i]}`);
    }
    byIndex.set(i, level);
  }
  const anchors = [...byIndex.entries()].sort((a, b) => a[0] - b[0]);

  // Bend the walk: between two anchors, add the same small amount on each
  // trading day, so the line reaches the next anchor exactly. After the
  // last anchor the walk goes on unbent.
  const level = new Array<number>(days.length);
  const [firstIndex, firstLevel] = anchors[0];
  for (let i = 0; i <= firstIndex; i++) level[i] = firstLevel;
  for (let k = 0; k < anchors.length; k++) {
    const [from, fromLevel] = anchors[k];
    const next = anchors[k + 1];
    const to = next ? next[0] : days.length - 1;
    let perDay = 0;
    if (next) {
      let tradingDays = 0;
      for (let i = from + 1; i <= to; i++) if (trades(days[i])) tradingDays++;
      perDay = (next[1] - fromLevel - (walk[to] - walk[from])) / tradingDays;
    }
    const shift = fromLevel - walk[from];
    let bend = 0;
    for (let i = from; i <= to; i++) {
      if (i > from && trades(days[i])) bend += perDay;
      level[i] = walk[i] + shift + bend;
    }
  }
  const prices = level.map(Math.exp);

  return {
    firstDay,
    lastDay: today,
    priceOn(day) {
      if (day <= firstDay) return prices[0];
      if (day >= today) return prices[prices.length - 1];
      return prices[index.get(day)!];
    },
    tradingDayOnOrBefore: onOrBefore,
  };
}
