import { Decimal, ZERO } from './decimal';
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
 *   pnl(D)  = (signed Σ position value) − net contribution to date.
 *             A short position is a NEGATIVE value (it gains as price falls); a
 *             BUY adds its cost (money into the basket), a SELL/short-open
 *             subtracts proceeds (money out), each converted to base at ITS OWN
 *             date's FX — the same external/internal split the portfolio pnl uses,
 *             so a buy enters at "weight 0" (cost lands in both value and
 *             contribution → pnl unchanged) and a close preserves realised pnl.
 *
 * Because the shape is the SAME `{ date, nav, pnl }` as `sweepNavSeries`, the
 * frontend's existing daily-linked TWRR chaining (`1 + Δpnl/prevNav`, rebased to
 * 0%) plots a basket line with no new client math — and the basket line uses the
 * identical convention to the portfolio line, so the two are comparable.
 *
 * Return semantics are **price + FX, net of trading fees** — dividends and other
 * realised cash income are NOT modelled (a basket has no cash to receive them
 * into), but a BUY/SELL's fees ARE folded into its contribution (a real cost), so
 * the basket carries a small fee drag the pure-price benchmark lines do not. This
 * is intentional: dividend exclusion keeps basket-vs-benchmark close to
 * apples-to-apples; including fees is simply more honest about the basket's own
 * cost. (The portfolio line, by contrast, also absorbs realised income via cash —
 * so a basket and the whole-portfolio line are not perfectly comparable.
 * Documented in ADR-46.)
 *
 * Missing-data policy is identical to the NAV sweep (never fabricate a value): if
 * for a day D any *held* tagged position has no close on/before D, or a required
 * FX rate is missing, or a past contribution could not be converted at its own
 * date, that day is **omitted** (a gap) — never reported as 0. A genuinely empty
 * day (nothing held, contribution intact) is a real 0 and IS emitted.
 *
 * Dates are UTC calendar days (`YYYY-MM-DD`); an event `date` is an ISO datetime
 * whose UTC calendar day is the only significant part.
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
  /** ISO datetime tiebreak among same-day transactions. */
  createdAt: string;
  positionId: string;
  qtyDelta: Decimal;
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

export type BasketEvent =
  | BasketSplitEvent
  | BasketQtyEvent
  | BasketContribEvent;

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

/** SPLIT before same-day txns; among POSQTY txns, createdAt order. CONTRIB is
 * order-independent within a day (net sum), so it ranks with the txns. */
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
  if (a.kind === 'POSQTY' && b.kind === 'POSQTY') {
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  }
  return 0;
}

/** Step a `YYYY-MM-DD` string forward by one UTC day. */
function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function sweepBasketSeries(input: BasketSweepInputs): NavHistoryPoint[] {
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
  // Sticky: set once a contribution cannot be converted at its own date. From
  // that flow's date forward the pnl baseline is unknown, so those days are
  // gapped rather than shown with a wrong pnl. Self-heals when the FX fact
  // arrives (the caller's date-scoped recompute).
  let contribBroken = false;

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
      qty.set(e.positionId, (qty.get(e.positionId) ?? ZERO).plus(e.qtyDelta));
      return;
    }
    // CONTRIB — convert at its own date; a missing rate breaks the baseline
    // (never fabricate by adding 0).
    const inBase = toBase(e.amount, e.currency, dayOf(e.date));
    if (inBase === null) contribBroken = true;
    else netContribBase = netContribBase.plus(inBase);
  };

  const out: NavHistoryPoint[] = [];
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
    // emit a partial/fabricated number). A broken contribution baseline likewise
    // gaps the day's pnl.
    let dayKnown = !contribBroken;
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
        pnl: signedValue.minus(netContribBase),
      });
    }
  }

  return out;
}
