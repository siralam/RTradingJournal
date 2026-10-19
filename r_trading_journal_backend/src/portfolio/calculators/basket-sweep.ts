import { Decimal, ZERO } from '../../common/decimal';
import { splitTradeQuantity } from './pnl-calculator';
import {
  NavHistoryPoint,
  SweepPositionMeta,
  convertToBaseUsdPivot,
} from './nav-sweep';

/**
 * Pure, framework-free historical sweep for a **tag basket** — the subset of
 * positions carrying one tag (dashboard "compare by tag", ADR-46).
 *
 * It is a deliberately separate calculator from `sweepNavSeries`, not a flagged
 * variant of it: the portfolio sweep bundles cash, deposits/withdrawals, FX
 * conversions and PROFIT/COST into NAV, whereas a basket has **no cash** and only
 * two kinds of flow (a BUY funds it, a SELL drains it). Forcing both through one
 * function would mean a cash/no-cash flag on the hot path — the wrong-abstraction
 * smell (`.agent/rules/technical-best-practises.md`). Only the genuinely-invariant
 * leaf, `convertToBaseUsdPivot`, is shared, so the two cannot drift on FX math.
 *
 * Per day D it emits `{ date, nav, pnl }` in base currency where:
 *   nav(D)  = Σ over tagged positions of |running qty × close@D → base| — the
 *             **gross exposure** (always ≥ 0). NO cash term — a basket holds
 *             positions, not cash. It is the chart's return DENOMINATOR; using the
 *             absolute sum (not the signed net value) keeps it positive and
 *             sign-stable for a net-SHORT or mixed long/short basket, so the
 *             client chaining (`Δpnl/prevNav`) yields the correct sign. For a
 *             long-only basket gross == net, so the common case is unchanged.
 *             Consequence: a return on GROSS exposure dilutes a market-neutral
 *             pair — a long leg +10% and an equal short leg +10% read as +10%
 *             (gross is 2× either leg), not +20%. This is the only consistent
 *             base without modelling margin; it is correct, not a magnitude bug.
 *   pnl(D)  = (signed Σ position value) + cumulative realised income
 *             − net contribution to date.
 *             A short position is a NEGATIVE value (it gains as price falls); a
 *             BUY adds its cost (money into the basket), a SELL/short-open
 *             subtracts proceeds (money out), each converted to base at ITS OWN
 *             date's FX — the same external/internal split the portfolio pnl uses,
 *             so a buy enters at "weight 0" (cost lands in both value and
 *             contribution → pnl unchanged) and a close preserves realised pnl.
 *             Realised cash income (journaled DIVIDEND/OTHERS) is added to pnl but
 *             NOT to nav — see the return-semantics note below.
 *
 *   openedExposureToDate(D) = running Σ of the gross exposure OPENED by every
 *             trade so far — the opening part of the trade's quantity change ×
 *             its trade price, converted to base at the trade's own date. A BUY
 *             that grows a long, a SELL that grows a short, and the new side of a
 *             flip count; a trade that only reduces a position adds 0. Trade
 *             value only, no fees (fees already reach pnl via the contribution).
 *
 * Why the extra series: a basket has NO cash, so money that enters the basket
 * on day D is not part of the previous day's `nav`. The client's daily chaining
 * therefore uses `base = prevNav + (openedExposureToDate(D) − openedExposureToDate(prev))`
 * — new money counts as if it arrived at the start of the day. Dividing by
 * `prevNav` alone made a large buy after a small or empty basket read as a huge
 * daily % move (ADR-46 amendment). It is a running total rather than a per-day
 * amount so the client's difference between two emitted points still includes
 * trades made on days the sweep omitted (gap days).
 *
 * The `{ date, nav, pnl }` part keeps the SAME meaning as `sweepNavSeries`, so
 * basket and portfolio lines share one convention and stay comparable.
 *
 * Return semantics are **total return: price + FX + journaled income, net of
 * trading fees**. A position's journaled DIVIDEND/OTHERS transactions are summed
 * into a single basket-level `cumulativeIncome` (an INCOME event) and added to
 * pnl — a dividend pays cash that LEAVES the basket (no cash bucket to receive
 * it), so it is captured as a running pnl gain rather than a value/contribution
 * change. On a dividend day `Δpnl = ΔbasketValue + dividend` over the unchanged
 * prior gross exposure, so the chained return for that day is the TOTAL return.
 * A BUY/SELL's fees are folded into its contribution (a real cost), so the basket
 * carries a small fee drag. Benchmark lines became total return too (auto-fetched
 * reinvested dividends, ADR-47), so basket-vs-benchmark stays apples-to-apples.
 *
 * The basket and whole-portfolio lines now agree on income in *absolute* base
 * amount (both fold the same `transactionCashEffect = +amount`), but NOT on the
 * per-day *% bump*: the basket chains income over gross exposure (no cash) while
 * the portfolio chains it over total NAV (cash included), so the same dividend
 * moves each line by a different percentage. Income is accumulated at BASKET
 * level, not per paying-position — a dividend from one (possibly already-flat)
 * position lifts the return measured over the whole basket's exposure, mirroring
 * how realised trading pnl is already attributed basket-wide.
 *
 * Limitations (both honest gaps, never fabricated): (1) **unjournaled** dividends
 * are missed — a manual-journal limitation. (2) Income realised on a UTC day when
 * the WHOLE basket holds nothing (gross exposure 0) has no exposure base for a
 * time-weighted return; that day is a real `nav:0` row with no return base, so
 * the client keeps the line flat there — the income still shows in `pnl` (the
 * tooltip) but never in the % line. This can happen with correct data: a
 * dividend is often paid after the position was fully sold. An accepted
 * residual (the "correct" % for income on zero exposure is ill-defined). See
 * ADR-46.
 *
 * Missing-data policy is identical to the NAV sweep (never fabricate a value): if
 * for a day D any *held* tagged position has no close on/before D, or a required
 * FX rate is missing, or a past contribution could not be converted at its own
 * date, that day is **omitted** (a gap) — never reported as 0. A genuinely empty
 * day (nothing held, contribution intact) is a real 0 and IS emitted.
 *
 * Dates are UTC calendar days (`YYYY-MM-DD`); an event `date` is an ISO datetime
 * whose UTC calendar day decides which day it lands on, and whose time orders
 * same-day trades (see `compareEvents`).
 */

/** A split: multiplies the running quantity of every basket position sharing `priceKey`. */
export type BasketSplitEvent = {
  kind: 'SPLIT';
  date: string;
  priceKey: string;
  ratio: Decimal;
};

/** A signed change to one basket position's running quantity (BUY +q / SELL −q). */
export type BasketQtyEvent = {
  kind: 'POSQTY';
  date: string;
  /** ISO datetime tiebreak among trades with the same `date`. */
  createdAt: string;
  positionId: string;
  qtyDelta: Decimal;
  /**
   * The trade price, in `currency` = the POSITION's currency (also for CRYPTO —
   * this is the journaled price, not the USD close). Values the exposure the
   * trade opens.
   */
  price: Decimal;
  currency: string;
};

/** One basket day: the shared `{ date, nav, pnl }` plus the opened-exposure total. */
export type BasketHistoryPoint = NavHistoryPoint & {
  /** Running Σ gross exposure opened by trades so far, in base. See file header. */
  openedExposureToDate: Decimal;
};

/**
 * A signed contribution to the basket, in `currency` (the position's currency):
 * `+cost` for a BUY (money into the basket), `−proceeds` for a SELL (money out).
 * Converted to base at the contribution's own date for the pnl baseline.
 */
export type BasketContribEvent = {
  kind: 'CONTRIB';
  date: string;
  currency: string;
  amount: Decimal;
};

/**
 * Realised cash income on a basket position — a journaled DIVIDEND (or OTHERS)
 * transaction, in `currency` (the position's currency). It is internal gain, not
 * an external contribution: a dividend pays cash that LEAVES the basket (there is
 * no cash bucket to receive it), so it is captured as a running **pnl** gain and
 * never touches `nav` (the gross-exposure denominator) or the contribution
 * baseline. Converted to base at its own date's FX. Mirrors how the portfolio
 * sweep folds DIVIDEND/OTHERS into NAV/pnl (`transactionCashEffect = +amount`),
 * so the basket line and the whole-portfolio line agree on journaled income.
 */
export type BasketIncomeEvent = {
  kind: 'INCOME';
  date: string;
  currency: string;
  amount: Decimal;
};

export type BasketEvent =
  | BasketSplitEvent
  | BasketQtyEvent
  | BasketContribEvent
  | BasketIncomeEvent;

export type BasketSweepInputs = {
  /** Inclusive UTC day range, `YYYY-MM-DD`. */
  fromDate: string;
  toDate: string;
  baseCurrency: string;
  /** The tagged positions only. */
  positions: SweepPositionMeta[];
  /** Need not be pre-sorted — this function sorts. */
  events: BasketEvent[];
  /**
   * Last known close on/before `day` for `priceKey`. STOCK → native quote
   * currency; CRYPTO → USD. `null` when no close exists on/before that day.
   */
  priceAt: (priceKey: string, day: string) => Decimal | null;
  /**
   * Units of `currency` per 1 USD on/before `day` (USD ⇒ 1). `null` when
   * unknown. Cross rate `C→B` is derived as `fxUsd(B) / fxUsd(C)`.
   */
  fxUsdAt: (currency: string, day: string) => Decimal | null;
};

const dayOf = (iso: string): string => iso.slice(0, 10);

/** SPLIT before same-day txns; among POSQTY txns, the full trade datetime, then
 * createdAt — the SAME order the position write hooks replay in
 * (`position-hooks.ts`). It matters because the exposure a trade opens depends
 * on the quantity before it. CONTRIB and INCOME are order-independent within a
 * day (net sums), so they rank with the txns. */
function eventRank(e: BasketEvent): number {
  return e.kind === 'SPLIT' ? 0 : 1;
}

function compareEvents(a: BasketEvent, b: BasketEvent): number {
  const da = dayOf(a.date);
  const db = dayOf(b.date);
  if (da !== db) return da < db ? -1 : 1;
  const ra = eventRank(a);
  const rb = eventRank(b);
  if (ra !== rb) return ra - rb;
  // Every same-rank event is compared on the same keys so the order is a true
  // total order — comparing only POSQTY pairs (and calling everything else
  // "equal") lets the sort place two POSQTY events in the wrong order.
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const ca = a.kind === 'POSQTY' ? a.createdAt : '';
  const cb = b.kind === 'POSQTY' ? b.createdAt : '';
  return ca < cb ? -1 : ca > cb ? 1 : 0;
}

/** Step a `YYYY-MM-DD` string forward by one UTC day. */
function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function sweepBasketSeries(
  input: BasketSweepInputs,
): BasketHistoryPoint[] {
  const {
    fromDate,
    toDate,
    baseCurrency,
    positions,
    events,
    priceAt,
    fxUsdAt,
  } = input;

  if (toDate < fromDate) return [];

  const sorted = [...events].sort(compareEvents);

  const qty = new Map<string, Decimal>();
  for (const p of positions) qty.set(p.positionId, ZERO);
  const positionsByKey = new Map<string, SweepPositionMeta[]>();
  for (const p of positions) {
    const list = positionsByKey.get(p.priceKey) ?? [];
    list.push(p);
    positionsByKey.set(p.priceKey, list);
  }

  let netContribBase = ZERO;
  // Running Σ gross exposure opened by trades, in base (see file header).
  let openedExposureBase = ZERO;
  // Running realised cash income (journaled DIVIDEND/OTHERS), in base. Added to
  // pnl, never to nav — a dividend pays cash that leaves the basket, so it is a
  // pnl gain on the (unchanged) gross-exposure denominator → that day's chained
  // return is the TOTAL return, not just price+FX.
  let cumulativeIncome = ZERO;
  // Sticky: set once a contribution cannot be converted at its own date. From
  // that flow's date forward the pnl baseline is unknown, so those days are
  // gapped rather than shown with a wrong pnl. Self-heals when the FX fact
  // arrives (the caller's date-scoped recompute).
  let contribBroken = false;
  // Sticky twin for income: an income whose own-date FX is missing breaks the
  // pnl baseline the same way (never fabricate by adding 0).
  let incomeBroken = false;

  const toBase = (
    amount: Decimal,
    currency: string,
    day: string,
  ): Decimal | null =>
    convertToBaseUsdPivot(amount, currency, baseCurrency, day, fxUsdAt);

  const applyEvent = (e: BasketEvent): void => {
    if (e.kind === 'SPLIT') {
      for (const p of positionsByKey.get(e.priceKey) ?? []) {
        qty.set(p.positionId, (qty.get(p.positionId) ?? ZERO).times(e.ratio));
      }
      return;
    }
    if (e.kind === 'POSQTY') {
      const before = qty.get(e.positionId) ?? ZERO;
      qty.set(e.positionId, before.plus(e.qtyDelta));
      // The same open/close rule the P&L replay uses (a flip opens only the new
      // side; a reduction opens nothing).
      const { openQty } = splitTradeQuantity(before, e.qtyDelta);
      if (openQty.isZero()) return;
      // Same currency + own-date FX lookup as this trade's CONTRIB, so the two
      // fail together — one sticky flag (`contribBroken`) covers both.
      const openedBase = toBase(
        openQty.times(e.price),
        e.currency,
        dayOf(e.date),
      );
      if (openedBase === null) contribBroken = true;
      else openedExposureBase = openedExposureBase.plus(openedBase);
      return;
    }
    if (e.kind === 'INCOME') {
      // Realised cash income — a running pnl gain, converted at its own date. A
      // missing rate breaks the pnl baseline (never fabricate by adding 0); from
      // here on the day's pnl is unknown until the FX fact arrives.
      const incomeBase = toBase(e.amount, e.currency, dayOf(e.date));
      if (incomeBase === null) incomeBroken = true;
      else cumulativeIncome = cumulativeIncome.plus(incomeBase);
      return;
    }
    // CONTRIB — convert at its own date; a missing rate breaks the baseline
    // (never fabricate by adding 0).
    const inBase = toBase(e.amount, e.currency, dayOf(e.date));
    if (inBase === null) contribBroken = true;
    else netContribBase = netContribBase.plus(inBase);
  };

  const out: BasketHistoryPoint[] = [];
  let cursor = 0;
  for (let day = fromDate; day <= toDate; day = nextDay(day)) {
    while (cursor < sorted.length && dayOf(sorted[cursor].date) <= day) {
      applyEvent(sorted[cursor]);
      cursor++;
    }

    // Two accumulators per day:
    //  - signedValue = Σ (signed) position value → the P&L base (a short is a
    //    NEGATIVE value, so it gains as price falls).
    //  - grossExposure = Σ |position value| → the chart's return DENOMINATOR
    //    (`nav`). Always ≥ 0, so a net-short or mixed long/short basket keeps a
    //    positive, sign-stable base and the client chaining (`Δpnl/prevNav`)
    //    yields the correct sign — without it a negative net value would invert
    //    the return. For a LONG-only basket grossExposure == signedValue, so the
    //    common case is unchanged (and still reconciles with the exposure card).
    let signedValue = ZERO;
    let grossExposure = ZERO;
    // A held position we cannot value makes the whole day unknown — gap it (never
    // emit a partial/fabricated number). A broken contribution OR income baseline
    // likewise gaps the day's pnl.
    let dayKnown = !contribBroken && !incomeBroken;
    for (const p of positions) {
      if (!dayKnown) break;
      const q = qty.get(p.positionId) ?? ZERO;
      if (q.isZero()) continue;
      const price = priceAt(p.priceKey, day);
      if (price === null) {
        dayKnown = false;
        break;
      }
      const valueNative = q.times(price);
      const valueCurrency = p.assetType === 'CRYPTO' ? 'USD' : p.currency;
      const inBase = toBase(valueNative, valueCurrency, day);
      if (inBase === null) {
        dayKnown = false;
        break;
      }
      signedValue = signedValue.plus(inBase);
      grossExposure = grossExposure.plus(inBase.abs());
    }

    if (dayKnown) {
      out.push({
        date: day,
        nav: grossExposure,
        // pnl = signed value + realised income − net contribution. Income lifts
        // pnl (total return) but NOT nav (the gross-exposure denominator).
        pnl: signedValue.plus(cumulativeIncome).minus(netContribBase),
        openedExposureToDate: openedExposureBase,
      });
    }
  }

  return out;
}
