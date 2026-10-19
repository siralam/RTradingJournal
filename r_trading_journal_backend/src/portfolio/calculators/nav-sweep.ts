import { Decimal, ZERO } from '../../common/decimal';

/**
 * Pure, framework-free historical NAV sweep (design §6.3).
 *
 * One chronological pass over the merged event stream, emitting one
 * `{ date, nav, pnl }` point per calendar day in `[fromDate, toDate]`
 * (inclusive). Flat days (no events) still produce a point — the holding is
 * re-valued at that day's price/FX, so the curve moves even without trades.
 *
 * NAV(D)  = Σ (running position quantity × close@D, converted to base)
 *           + Σ (running per-currency cash, converted to base)
 * pnl(D)  = NAV(D) − net external contribution to date
 *           (Σ DEPOSIT − Σ WITHDRAWAL, each converted to base at its own
 *           date). DEPOSIT/WITHDRAWAL are *external capital* (the investor
 *           putting money in / taking it out) — excluded from P&L. PROFIT
 *           and COST cashflows ARE realised P&L (that is exactly why they
 *           are a separate cashflow type from DEPOSIT/WITHDRAWAL): they move
 *           cash → move NAV but are NOT contributions, so they correctly
 *           flow into `pnl`. Trade/FX cash is internal NAV growth, likewise
 *           not a contribution. Same external/internal split as the live
 *           XIRR metric. (`pnl` here is the *cumulative* curve; a per-day
 *           delta P&L would be a separate metric, currently unplanned.)
 *
 * Missing-data policy (design §9.8 — eventually-consistent backfill window):
 * a fabricated value must never be shown. If, for a day D, any *held*
 * position has no close on/before D, or a required FX rate is missing, or a
 * past external contribution could not be converted at its own date, that
 * day's NAV/pnl is *unknown* and the day is **omitted** from the series (a
 * gap) — never reported as 0. Other days still render; the gap self-corrects
 * once the backfill fact arrives (the caller's fact-version cache key
 * changes → recompute). A genuinely empty day (no holdings, no cash) is a
 * real 0, not a gap.
 *
 * Dates are handled as UTC calendar days (`YYYY-MM-DD`). Event `date` is an
 * ISO datetime string; only its UTC calendar day is significant.
 */

export type SweepPositionMeta = {
  positionId: string;
  /**
   * Price-history lookup key: canonicalSymbol ?? ticker (STOCK),
   * cryptoAssetId (CRYPTO), or the position id (CUSTOM — per-position
   * synthetic series built by `buildCustomPriceResolvers`; the id can never
   * collide with a real stock ticker, so a free-text CUSTOM ticker like
   * "AAPL" never picks up AAPL's closes/splits).
   */
  priceKey: string;
  assetType: 'STOCK' | 'CRYPTO' | 'CUSTOM';
  /**
   * The position's quote currency. Prices a STOCK/CUSTOM holding (CRYPTO
   * closes are USD-quoted instead) — but it is NEVER ignorable, for any asset
   * type: every transaction type (BUY/SELL/DIVIDEND/OTHERS) emits its CASH
   * event denominated in this currency, so the sweep needs its FX series to
   * value the resulting cash balance
   * (`collectSweepHistoryKeys` collects it unconditionally; a missing FX
   * series gaps the whole day).
   */
  currency: string;
};

/** A split: multiplies the running quantity of every position sharing `priceKey`. */
export type SweepSplitEvent = {
  kind: 'SPLIT';
  date: string;
  priceKey: string;
  ratio: Decimal;
};

/** A signed change to one position's running quantity (BUY +q / SELL −q). */
export type SweepQtyEvent = {
  kind: 'POSQTY';
  date: string;
  /** ISO datetime tiebreak among same-day transactions. */
  createdAt: string;
  positionId: string;
  qtyDelta: Decimal;
};

/**
 * A signed change to one currency's running cash.
 * `external` = 'IN' for DEPOSIT, 'OUT' for WITHDRAWAL (counted in the
 * contribution base for pnl); null for trade cash / FX legs / PROFIT / COST
 * (internal NAV growth, not an external flow).
 */
export type SweepCashEvent = {
  kind: 'CASH';
  date: string;
  currency: string;
  delta: Decimal;
  external: 'IN' | 'OUT' | null;
};

export type SweepEvent = SweepSplitEvent | SweepQtyEvent | SweepCashEvent;

export type SweepInputs = {
  /** Inclusive UTC day range, `YYYY-MM-DD`. */
  fromDate: string;
  toDate: string;
  baseCurrency: string;
  positions: SweepPositionMeta[];
  /** Need not be pre-sorted — this function sorts. */
  events: SweepEvent[];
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

export type NavHistoryPoint = {
  date: string;
  nav: Decimal;
  pnl: Decimal;
};

const dayOf = (iso: string): string => iso.slice(0, 10);

/**
 * Convert `amount` of `currency` to `baseCurrency` at `day` via a USD pivot,
 * using a last-known-on/before `fxUsdAt` resolver (units of `currency` per
 * 1 USD; USD ⇒ 1). Returns `null` when either leg's rate is unknown or the
 * from-rate is zero — callers must treat `null` as "unconvertible", never 0.
 *
 * Single source of truth for date-FX base conversion: the sweep's per-day
 * valuation and the YTD external-flow valuation (NavHistoryService) both use
 * it so they cannot drift apart.
 */
export function convertToBaseUsdPivot(
  amount: Decimal,
  currency: string,
  baseCurrency: string,
  day: string,
  fxUsdAt: (currency: string, day: string) => Decimal | null,
): Decimal | null {
  if (currency === baseCurrency) return amount;
  const rFrom = currency === 'USD' ? new Decimal(1) : fxUsdAt(currency, day);
  const rBase =
    baseCurrency === 'USD' ? new Decimal(1) : fxUsdAt(baseCurrency, day);
  // Symmetric zero-guard: a 0 from-rate breaks the division; a 0 base-rate
  // would silently swallow the value to 0. Either is a corrupt row — refuse.
  if (rFrom === null || rBase === null || rFrom.isZero() || rBase.isZero()) {
    return null;
  }
  return amount.times(rBase).div(rFrom);
}

/** SPLIT before same-day txns (§6.1); among txns, createdAt order. */
function eventRank(e: SweepEvent): number {
  return e.kind === 'SPLIT' ? 0 : 1;
}

function compareEvents(a: SweepEvent, b: SweepEvent): number {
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

export function sweepNavSeries(input: SweepInputs): NavHistoryPoint[] {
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
  const cash = new Map<string, Decimal>();
  let netContribBase = ZERO;
  // Sticky: set once a past external contribution cannot be converted at its
  // own date. From that flow's date forward the contribution baseline (hence
  // pnl) is unknown, so those days are gapped rather than shown with a wrong
  // pnl. Self-heals when the FX fact arrives (fact-version recompute).
  let contribBroken = false;

  /** Convert `amount` of `currency` to base at `day`; null if unconvertible. */
  const toBase = (
    amount: Decimal,
    currency: string,
    day: string,
  ): Decimal | null =>
    convertToBaseUsdPivot(amount, currency, baseCurrency, day, fxUsdAt);

  const applyEvent = (e: SweepEvent): void => {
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
    // CASH
    cash.set(e.currency, (cash.get(e.currency) ?? ZERO).plus(e.delta));
    if (e.external !== null) {
      // Convert the contribution at its own date. If that date's FX is not
      // yet backfilled the baseline is unknown — mark it broken (never
      // fabricate by adding 0); days from here on are gapped until the fact
      // arrives and the fact-version cache key changes (§9.8).
      const inBase = toBase(e.delta, e.currency, dayOf(e.date));
      if (inBase === null) contribBroken = true;
      else netContribBase = netContribBase.plus(inBase);
    }
  };

  const out: NavHistoryPoint[] = [];
  let cursor = 0;
  for (let day = fromDate; day <= toDate; day = nextDay(day)) {
    while (cursor < sorted.length && dayOf(sorted[cursor].date) <= day) {
      applyEvent(sorted[cursor]);
      cursor++;
    }

    let nav = ZERO;
    // A held position or non-zero cash we cannot value makes the *whole*
    // day's NAV unknown — gap it (never emit a partial/fabricated number).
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
      nav = nav.plus(inBase);
    }
    if (dayKnown) {
      for (const [currency, amount] of cash) {
        if (amount.isZero()) continue;
        const inBase = toBase(amount, currency, day);
        if (inBase === null) {
          dayKnown = false;
          break;
        }
        nav = nav.plus(inBase);
      }
    }

    // Omit unknown days (gap). A genuinely empty day (no holdings/cash,
    // contribution intact) is a real 0 and IS emitted.
    if (dayKnown) out.push({ date: day, nav, pnl: nav.minus(netContribBase) });
  }

  return out;
}
