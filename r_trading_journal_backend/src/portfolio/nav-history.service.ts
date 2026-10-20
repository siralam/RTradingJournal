import { timeSpan } from '../common/request-spans';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { serializeDecimal } from '../common/decimal';
import { Decimal, ZERO } from '../common/decimal';
import {
  buildNearestPriorResolver as buildResolver,
  isoDay,
} from '../common/nearest-prior-resolver';
import { parseDayParam } from '../common/day-param';
import {
  NavHistoryPoint,
  SweepEvent,
  SweepPositionMeta,
  sweepNavSeries,
  convertToBaseUsdPivot,
} from './calculators/nav-sweep';
import {
  BasketEvent,
  BasketHistoryPoint,
  sweepBasketSeries,
} from './calculators/basket-sweep';
import {
  CustomPriceAnchor,
  buildCustomPriceSeries,
} from './calculators/custom-price';
import {
  transactionCashEffect,
  fxConversionEffects,
} from './write-hooks/cash-effect';
import { acquirePortfolioSnapshotLock } from './write-hooks/nav-snapshot-evict';

// ~100y guard: only rejects clearly-pathological ranges (a malformed/abuse
// request), not a legitimate long history. A real user with 20y of trades +
// 20y of pre-history is well within this; raise it if that ever changes.
const MAX_RANGE_DAYS = 100 * 366;
const DEFAULT_WINDOW_DAYS = 365;

type SerializedPoint = { date: string; nav: string; pnl: string };
/** A tag-basket point also carries the opened-exposure running total. */
type SerializedBasketPoint = SerializedPoint & { openedExposureToDate: string };

/** Step a `YYYY-MM-DD` day ±1 UTC calendar day. */
function shiftIsoDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDay(d);
}
const nextIsoDay = (day: string): string => shiftIsoDay(day, 1);
/**
 * Exported because `PortfolioService.computeDayPnl` steps back from today to
 * find the previous close, and it compares that day against the same
 * pre-inception boundary this file's sweep uses — the two must step days
 * identically, so they share one implementation rather than two.
 */
export const prevIsoDay = (day: string): string => shiftIsoDay(day, -1);

/**
 * Sweep price-history lookup key per asset type (SweepPositionMeta.priceKey):
 * STOCK → canonicalSymbol ?? ticker, CRYPTO → cryptoAssetId (?? ticker for a
 * legacy row missing the FK), CUSTOM → the position id — a per-position
 * synthetic-series key that can never collide with a real stock ticker, so a
 * free-text CUSTOM ticker like "AAPL" never inherits AAPL's closes or splits.
 */
function sweepPriceKey(p: {
  id: string;
  assetType: string;
  ticker: string;
  canonicalSymbol: string | null;
  cryptoAssetId: string | null;
}): string {
  if (p.assetType === 'CRYPTO') return p.cryptoAssetId ?? p.ticker;
  if (p.assetType === 'CUSTOM') return p.id;
  return p.canonicalSymbol ?? p.ticker;
}

/**
 * The history-table series a set of sweep positions requires — the ONE place
 * encoding "which history series does this position need", shared by the
 * portfolio sweep (`computeSeries`) and the tag-basket sweep
 * (`computeBasketSeries`) so the rule cannot drift between them:
 *   - CRYPTO → its `priceKey` in the crypto price series (USD-quoted);
 *   - STOCK  → its `priceKey` in the stock price series;
 *   - CUSTOM → no history-table price key (its per-position series is
 *     synthesized from its own transactions + manual price);
 *   - EVERY non-USD position currency → that currency's FX series,
 *     regardless of asset type: crypto prices are USD-quoted, but a crypto
 *     position's transactions (BUY/SELL/DIVIDEND/OTHERS alike) emit CASH
 *     events in the POSITION currency, and valuing that cash balance needs
 *     the FX series. A missing FX series nulls `toBase` and gaps the
 *     whole day — durable in the snapshot-memoized portfolio sweep.
 * Seeded with the base currency (every base conversion needs it); the
 * returned sets are mutable — `computeSeries` keeps adding the cashflow /
 * FX-conversion currencies it alone sweeps.
 */
function collectSweepHistoryKeys(
  posMeta: SweepPositionMeta[],
  baseCurrency: string,
): {
  stockKeys: Set<string>;
  cryptoKeys: Set<string>;
  fxCurrencies: Set<string>;
} {
  const stockKeys = new Set<string>();
  const cryptoKeys = new Set<string>();
  const fxCurrencies = new Set<string>();
  if (baseCurrency !== 'USD') fxCurrencies.add(baseCurrency);
  for (const p of posMeta) {
    if (p.assetType === 'CRYPTO') cryptoKeys.add(p.priceKey);
    else if (p.assetType === 'STOCK') stockKeys.add(p.priceKey);
    if (p.currency !== 'USD') fxCurrencies.add(p.currency);
  }
  return { stockKeys, cryptoKeys, fxCurrencies };
}

/**
 * Build the per-position synthetic price series for every CUSTOM position
 * (ADR-51), keyed by the position id — exactly the `sweepPriceKey` a CUSTOM
 * position carries, so `withCustomPrices` can route the sweep's `priceAt`
 * lookups to it. Anchors: each priced BUY/SELL at its UTC day (chronological,
 * so the latest same-day trade is the day's observation), then the manual
 * price at its `manualPriceUpdatedAt` day LAST — the user's explicit price
 * wins a same-day tie (the manual-price eviction rule in
 * `PositionsService.updateManualPrice` relies on this tie direction).
 */
function buildCustomPriceResolvers(
  positions: Array<{
    id: string;
    assetType: string;
    manualPrice: Decimal | null;
    manualPriceUpdatedAt: Date | null;
  }>,
  transactions: Array<{
    positionId: string;
    type: string;
    date: Date;
    createdAt: Date;
    quantity: Decimal | null;
    price: Decimal | null;
  }>,
): Map<string, (day: string) => Decimal | null> {
  const series = new Map<string, (day: string) => Decimal | null>();
  const customs = positions.filter((p) => p.assetType === 'CUSTOM');
  if (customs.length === 0) return series;

  const customIds = new Set(customs.map((p) => p.id));
  const tradesByPosition = new Map<
    string,
    { date: Date; createdAt: Date; price: Decimal }[]
  >();
  for (const t of transactions) {
    // Same guard as the sweep's POSQTY events: only a priced BUY/SELL is a
    // real observation (DIVIDEND/OTHERS are amount-based, never prices).
    if (!customIds.has(t.positionId)) continue;
    if ((t.type !== 'BUY' && t.type !== 'SELL') || !t.quantity || !t.price) {
      continue;
    }
    const list = tradesByPosition.get(t.positionId) ?? [];
    list.push({ date: t.date, createdAt: t.createdAt, price: t.price });
    tradesByPosition.set(t.positionId, list);
  }

  for (const p of customs) {
    const trades = (tradesByPosition.get(p.id) ?? []).sort(
      (a, b) =>
        a.date.getTime() - b.date.getTime() ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
    const anchors: CustomPriceAnchor[] = trades.map((t) => ({
      day: isoDay(t.date),
      price: t.price,
    }));
    if (p.manualPrice !== null && p.manualPriceUpdatedAt !== null) {
      anchors.push({
        day: isoDay(p.manualPriceUpdatedAt),
        price: p.manualPrice,
      });
    }
    series.set(p.id, buildCustomPriceSeries(anchors));
  }
  return series;
}

/**
 * Route `priceAt` lookups for CUSTOM keys (position ids) to their synthetic
 * series; everything else falls through to the history-table resolver.
 * Identity when the portfolio has no CUSTOM positions.
 */
function withCustomPrices(
  custom: Map<string, (day: string) => Decimal | null>,
  base: (key: string, day: string) => Decimal | null,
): (key: string, day: string) => Decimal | null {
  if (custom.size === 0) return base;
  return (key, day) => {
    const customSeries = custom.get(key);
    return customSeries ? customSeries(day) : base(key, day);
  };
}
/** ISO `YYYY-MM-DD` strings sort lexically, so min/max is a plain compare. */
const minDay = (a: string, b: string): string => (a < b ? a : b);
const maxDay = (a: string, b: string): string => (a > b ? a : b);

/**
 * Historical NAV sweep + endpoint backing (design §6.3 / §6.5).
 *
 * Both public readers (`getNavHistory` equity curve, `getNavOnDate` YTD
 * anchor — and via them the TWRR inception sweep) serve through the
 * persistent date-scoped `nav_snapshot` store (`getDailyPoints`): present
 * rows are lookups, only the missing contiguous suffix is recomputed by the
 * single-pass sweep and memoized. Invalidation is date-scoped eviction —
 * `evictNavSnapshotsFrom` deletes rows `>= earliest affected day` and lowers
 * the watermark; it is wired into every NAV-affecting mutation's
 * `$transaction` (write hooks) and into the backfill ingestion events
 * (`NavFactEvictionListener`), so a write or late fact recomputes only the
 * affected tail, never the whole inception span. This replaced the earlier
 * Redis version-keyed full-window cache (`navhist:`/`navday:` keys with
 * mutation+fact version components).
 */
@Injectable()
export class NavHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolve and validate the `[from, to]` window. Defaults: `to` = today
   * (UTC), `from` = 365 days back. Both inclusive, `YYYY-MM-DD`.
   */
  resolveRange(
    from?: string,
    to?: string,
  ): { fromDate: string; toDate: string } {
    const today = isoDay(new Date());
    const toDate = parseDayParam(to ?? today, 'to');
    // A future `to` is meaningless for a *historical* curve (and would only
    // produce gapped days). Reject rather than silently clamp.
    if (toDate > today) {
      throw new BadRequestException('`to` cannot be in the future');
    }
    let fromDate: string;
    if (from) {
      fromDate = parseDayParam(from, 'from');
    } else {
      const d = new Date(`${toDate}T00:00:00.000Z`);
      d.setUTCDate(d.getUTCDate() - (DEFAULT_WINDOW_DAYS - 1));
      fromDate = isoDay(d);
    }
    if (fromDate > toDate) {
      throw new BadRequestException('`from` must be on or before `to`');
    }
    const spanDays =
      (Date.parse(`${toDate}T00:00:00Z`) -
        Date.parse(`${fromDate}T00:00:00Z`)) /
      86_400_000;
    if (spanDays > MAX_RANGE_DAYS) {
      throw new BadRequestException(
        `Requested range too large (max ${MAX_RANGE_DAYS} days)`,
      );
    }
    return { fromDate, toDate };
  }

  /**
   * The equity-curve series for `[fromDate, toDate]`, in base currency,
   * served through the persistent snapshot store. Decimal values are
   * serialized numerically (`serializeDecimal`) on egress — a memoized point
   * round-trips Postgres `DECIMAL(65,30)` while a freshly-swept one carries
   * the sweep's native scale; the two are numerically equal but not
   * `.toString()`-identical, so serialization is the normalisation point.
   */
  async getNavHistory(
    portfolioId: string,
    fromDate: string,
    toDate: string,
  ): Promise<SerializedPoint[]> {
    const points = await this.getDailyPoints(portfolioId, fromDate, toDate);
    return points.map((p) => ({
      date: p.date,
      nav: serializeDecimal(p.nav),
      pnl: serializeDecimal(p.pnl),
    }));
  }

  /**
   * The tag-basket equity curve for `[fromDate, toDate]`: the subset of
   * positions carrying `tagId`, valued daily into the same `{ date, nav, pnl }`
   * shape as `getNavHistory` so the dashboard chart rebases it into a
   * time-weighted % line with no new client math. `nav` here is the basket's
   * **gross exposure** (Σ |held tagged position value|, base currency) — the
   * chart's return denominator, always ≥ 0 so a net-SHORT or mixed long/short
   * basket still charts with the correct sign; `pnl` is the SIGNED value − net
   * contribution (a short is a negative value that gains as price falls; a BUY
   * funds the basket, a SELL/short-open drains it). For a long-only basket gross
   * == net, so it still reconciles with the Exposure-by-tag card.
   *
   * NOT served through the `nav_snapshot` store (that store is keyed per
   * `(portfolio, base)`, not per tag): a basket series is recomputed on every
   * request. Acceptable at the ~100-concurrent target for a deliberate user
   * action; the browser's TanStack cache covers repeat views. A persistent
   * per-tag store is a possible future optimisation (the per-request recompute is a
   * deliberate choice).
   *
   * `userId` validates tag ownership: a tag that is not the caller's → 404
   * (security through obscurity). A valid tag with no positions → an empty (but
   * honest) series, never 404.
   *
   * Includes positions already CLOSED (the `tags` filter ignores
   * `currentQuantity`): the sweep replays each position's full transaction
   * history, so a position closed within the window contributes its return up to
   * its sale, and a position closed before the window is a harmless constant pnl
   * offset that cancels in the chart's rebasing. This is the "include
   * closed-in-window" choice — no survivorship bias.
   */
  async getBasketNavHistory(
    userId: string,
    portfolioId: string,
    tagId: string,
    fromDate: string,
    toDate: string,
  ): Promise<SerializedBasketPoint[]> {
    const tag = await this.prisma.tag.findFirst({
      where: { id: tagId, userId, deletedAt: null },
      select: { id: true },
    });
    if (tag === null) {
      throw new NotFoundException('Tag not found');
    }

    const baseCurrency = await timeSpan('nav.baseCurrency', () =>
      this.getBaseCurrency(portfolioId),
    );
    const points = await this.computeBasketSeries(
      this.prisma,
      portfolioId,
      baseCurrency,
      tagId,
      fromDate,
      toDate,
    );
    return points.map((p) => ({
      date: p.date,
      nav: serializeDecimal(p.nav),
      pnl: serializeDecimal(p.pnl),
      openedExposureToDate: serializeDecimal(p.openedExposureToDate),
    }));
  }

  /**
   * NAV in base currency on a single calendar day (`YYYY-MM-DD`), or `null`
   * when that day is a §6.3 gap (a held position with no price/FX yet, or an
   * unconvertible past contribution) — the caller must treat `null` as
   * "cannot honestly value", never as 0.
   *
   * Backs the true calendar-YTD metric (§6.4): the opening NAV @ 1 Jan is the
   * first XIRR inflow. Served through the persistent snapshot store: once the
   * day is within the computed frontier this is a single indexed row lookup
   * (a no-row day inside the frontier IS the gap answer — `null`, never a
   * fabricated 0), and a mutation/fact eviction only reaches it when the
   * affected tail extends back to this day.
   */
  async getNavOnDate(
    portfolioId: string,
    day: string,
  ): Promise<Decimal | null> {
    const points = await this.getDailyPoints(portfolioId, day, day);
    return points.length > 0 ? points[0].nav : null;
  }

  /**
   * Value a set of external cashflows (DEPOSIT / WITHDRAWAL) in base currency
   * at **each flow's own-date FX** (from `fx_rate_history`, via the same
   * USD-pivot resolver + `convertToBaseUsdPivot` the historical sweep uses —
   * so they cannot drift). Returns each flow's *signed* base value
   * (DEPOSIT +, WITHDRAWAL −) and their sum.
   *
   * Used by both the YTD metrics (`ytdPnl` / `ytdReturn` de-annualised XIRR)
   * and the since-inception lifetime de-annualised XIRR; the caller filters
   * which flows to pass. Returns `null` if **any** flow needs a historical
   * FX rate
   * that is missing (a §6.3 gap): the caller surfaces "0" — never fabricate
   * a number from a wrong (e.g. today's) rate.
   *
   * A flow's "own date" is the UTC calendar date of its `occurredAt` (all
   * historical NAV math is UTC, ADR-20). A user-timezone day was rejected: it
   * needs per-user FX lookups, makes the flow's day differ from the FX-rate
   * day, and ECB rates are UTC trading days anyway.
   *
   * Base-currency flows need no history (fast path, no DB hit).
   */
  async externalFlowsInBaseAtDateFx(
    portfolioId: string,
    flows: {
      currency: string;
      amount: Decimal;
      date: Date;
      type: 'DEPOSIT' | 'WITHDRAWAL';
    }[],
  ): Promise<{
    items: { signedBase: Decimal; date: Date }[];
    total: Decimal;
  } | null> {
    if (flows.length === 0) return { items: [], total: ZERO };

    const portfolio = await this.prisma.portfolio.findUniqueOrThrow({
      where: { id: portfolioId },
      select: { currency: true },
    });
    const baseCurrency = portfolio.currency;

    // USD-pivot needs fxUsdAt(flowCurrency) and fxUsdAt(baseCurrency); USD and
    // base-currency legs are implicit (handled by convertToBaseUsdPivot).
    const need = new Set<string>();
    if (baseCurrency !== 'USD') need.add(baseCurrency);
    for (const f of flows) {
      if (f.currency !== 'USD' && f.currency !== baseCurrency) {
        need.add(f.currency);
      }
    }

    let fxResolver: (key: string, day: string) => Decimal | null = () => null;
    if (need.size > 0) {
      const maxFlow = flows.reduce(
        (m, f) => (f.date > m ? f.date : m),
        flows[0].date,
      );
      const toBound = new Date(`${isoDay(maxFlow)}T23:59:59.999Z`);
      const rows = await this.prisma.fxRateHistory.findMany({
        where: { quote: { in: [...need] }, date: { lte: toBound } },
        select: { quote: true, date: true, rate: true },
      });
      fxResolver = buildResolver(
        rows.map((r) => ({
          key: r.quote,
          day: isoDay(r.date),
          value: r.rate,
        })),
      );
    }

    const items: { signedBase: Decimal; date: Date }[] = [];
    let total = ZERO;
    for (const f of flows) {
      const signed = f.type === 'DEPOSIT' ? f.amount : f.amount.negated();
      const base = convertToBaseUsdPivot(
        signed,
        f.currency,
        baseCurrency,
        isoDay(f.date),
        fxResolver,
      );
      if (base === null) return null; // §6.3 gap — caller surfaces "0"
      items.push({ signedBase: base, date: f.date });
      total = total.plus(base);
    }
    return { items, total };
  }

  // ─── persistent NAV snapshot store (design §6.5) ─────────────────────────

  /**
   * Daily NAV points for `[from, to]` (inclusive, `YYYY-MM-DD`) in base
   * currency, served through the persistent `nav_snapshot` store so a write or
   * backfill tick recomputes only the affected date tail — not the whole
   * inception span. This is the read-through replacement for the version-keyed
   * Redis nav cache (removed — both production readers now serve through here).
   *
   * Memoization model (per `(portfolio, baseCurrency)`):
   *  - `nav_snapshot` holds one row per KNOWN-valued day; a §6.3 gap day has NO
   *    row (never a fabricated 0). The valuation is identical to the live sweep.
   *  - `nav_snapshot_meta.computedThrough` is the contiguous frontier: rows are
   *    authoritative for every known day in `[earliestEventDay, computedThrough]`.
   *    A day `<= computedThrough` with no row is a genuine gap (skip); a day
   *    `> computedThrough` is not-yet-computed and triggers a tail recompute.
   *  - Eviction (`evictNavSnapshotsFrom`, wired into the write path separately)
   *    deletes rows `>= D` and pulls the frontier back to `D - 1`, so the next
   *    read recomputes only `[D, to]`.
   *
   * Pre-inception days (`< earliestEventDay`) are provably empty (no event has
   * happened yet → qty 0, cash 0 → NAV 0). They are computed directly via the
   * sweep — the SAME code that emits today's real 0 — and deliberately NOT
   * memoized and NOT synthesized, so there is no fabricated-0 risk and the
   * frontier origin stays anchored at `earliestEventDay`.
   */
  async getDailyPoints(
    portfolioId: string,
    from: string,
    to: string,
  ): Promise<NavHistoryPoint[]> {
    // Timed as one phase from the OUTSIDE rather than around the recompute
    // branch inside: the operator question is "did the NAV store cost this
    // request time", and a slow LOOKUP (cold page cache, lock wait) is just as
    // much an answer as a slow recompute. The many early returns below also
    // make a single outer wrapper the only placement that cannot miss a path.
    return timeSpan('nav.snapshot', () =>
      this.getDailyPointsInner(portfolioId, from, to),
    );
  }

  private async getDailyPointsInner(
    portfolioId: string,
    from: string,
    to: string,
  ): Promise<NavHistoryPoint[]> {
    // Internal guard only — every production caller passes a `resolveRange`-
    // validated window (which already rejects `from > to`). An inverted range
    // here is a caller bug; return empty rather than recompute a negative span.
    if (to < from) return [];

    const baseCurrency = await this.getBaseCurrency(portfolioId);
    // `earliest` is read OUTSIDE the lock and drives the (non-memoized)
    // pre-inception slice and `memoFrom`; the recompute re-reads it UNDER the
    // lock (`earliestLocked`) to drive the persisted range. The split is a
    // deliberate read-consistency trade-off: the STORE stays exact (everything
    // that writes uses the locked value), but a SINGLE in-flight request can be
    // transiently short if an inception-shifting edit (a backdated first event,
    // or deleting the first-ever event) commits in the sub-ms gap between this
    // read and the lock — never a fabricated 0, never a stored hole, and the
    // next read (fresh `earliest`) is exact. Holding the lock across the pre-
    // slice + final read for single-call exactness isn't worth it at the
    // ~100-concurrent target (CLAUDE.md rule 11).
    const earliest = await timeSpan('nav.earliest', () =>
      this.earliestEventDay(portfolioId),
    );

    // No events ever → every day is a real, empty 0. Compute directly (trivial,
    // no held positions) and do not memoize — there is nothing to invalidate.
    if (earliest === null) {
      return this.computeSeries(
        this.prisma,
        portfolioId,
        baseCurrency,
        from,
        to,
      );
    }

    // Pre-inception slice [from, min(to, earliest - 1)]: real 0s from the sweep,
    // never stored. Only present when the request reaches before the first event.
    const preSlice: NavHistoryPoint[] =
      from < earliest
        ? await this.computeSeries(
            this.prisma,
            portfolioId,
            baseCurrency,
            from,
            minDay(to, prevIsoDay(earliest)),
          )
        : [];

    // Entire window is pre-inception → the slice above is the whole answer.
    if (to < earliest) return preSlice;

    // Memoized slice [max(from, earliest), to]. Ensure the frontier reaches `to`,
    // then read the window back.
    const meta = await timeSpan('nav.meta', () =>
      this.prisma.navSnapshotMeta.findUnique({
        where: {
          portfolioId_baseCurrency: { portfolioId, baseCurrency },
        },
        select: { computedThrough: true },
      }),
    );
    const frontier = meta === null ? null : isoDay(meta.computedThrough);

    if (frontier === null || to > frontier) {
      // A recompute is (optimistically) needed. Do EVERYTHING that decides the
      // recompute range under one per-portfolio advisory lock — not just the
      // persist. The watermark and earliest are CONTROL values: if they are read
      // before the lock, an eviction (atomic with its mutation, and serialized
      // by this same lock) can commit in the gap, lower the watermark below the
      // tail we recompute, and our `GREATEST` watermark advance to `to` would
      // then claim the evicted mid-range days are authoritative while no row
      // exists for them — a permanent hole. Re-reading both INSIDE the lock
      // makes the recompute range reflect any eviction that won the lock first;
      // if instead WE win the lock, the eviction runs after us and re-deletes
      // anything we wrote. Either way: no hole.
      //
      // `timeout` is raised above the 5s interactive-tx default because the
      // FIRST cold build of a long-lived portfolio sweeps inception→to on this
      // single (locked) connection; the per-portfolio key bounds contention to
      // same-portfolio callers.
      await timeSpan('nav.recompute', () =>
        this.prisma.$transaction(
          async (tx) => {
            await acquirePortfolioSnapshotLock(tx, portfolioId);

            const earliestLocked = await this.earliestEventDayOn(
              tx,
              portfolioId,
            );
            if (earliestLocked === null || to < earliestLocked) return;
            const metaLocked = await tx.navSnapshotMeta.findUnique({
              where: {
                portfolioId_baseCurrency: { portfolioId, baseCurrency },
              },
              select: { computedThrough: true },
            });
            const frontierLocked =
              metaLocked === null ? null : isoDay(metaLocked.computedThrough);
            // A concurrent recompute may already have extended past `to`.
            if (frontierLocked !== null && to <= frontierLocked) return;

            // `recomputeStart` = first not-yet-computed day, clamped to
            // `earliestLocked` so the recompute never dips into (and memoizes)
            // pre-inception days — those stay out of the table and are served as
            // real 0s by the pre-inception slice.
            const recomputeStart = maxDay(
              frontierLocked === null
                ? earliestLocked
                : nextIsoDay(frontierLocked),
              earliestLocked,
            );
            const fresh = await this.computeSeries(
              tx,
              portfolioId,
              baseCurrency,
              recomputeStart,
              to,
            );
            await this.persistSnapshots(
              tx,
              portfolioId,
              baseCurrency,
              fresh,
              to,
            );
          },
          { timeout: 30_000 },
        ),
      );
    }

    const memoFrom = maxDay(from, earliest);
    const rows = await timeSpan('nav.read', () =>
      this.prisma.navSnapshot.findMany({
        where: {
          portfolioId,
          baseCurrency,
          date: {
            gte: new Date(`${memoFrom}T00:00:00.000Z`),
            lte: new Date(`${to}T00:00:00.000Z`),
          },
        },
        select: { date: true, nav: true, pnl: true },
        orderBy: { date: 'asc' },
      }),
    );
    const memoSlice: NavHistoryPoint[] = rows.map((r) => ({
      date: isoDay(r.date),
      nav: r.nav,
      pnl: r.pnl,
    }));

    return [...preSlice, ...memoSlice];
  }

  /**
   * Persist a freshly-recomputed contiguous tail and advance the frontier to
   * `through`, on the caller's transaction `tx`. The caller (the recompute
   * branch of `getDailyPoints`) holds the per-portfolio advisory lock for this
   * whole transaction, so rows + watermark move together AND no concurrent
   * eviction can interleave — that is what makes the persist safe.
   *
   * Still defensively idempotent: `createMany(skipDuplicates)` no-ops on an
   * existing `(portfolio, base, date)` (the sweep is deterministic) and the meta
   * upsert uses `GREATEST` so the watermark never regresses.
   *
   * `through` (not `max(points.date)`) is the frontier: gap days inside
   * `[recomputeStart, through]` produce no row, yet the whole range is now
   * authoritatively "computed", so the watermark must advance to `through` to
   * stop re-recomputing the gap tail on every read.
   */
  private async persistSnapshots(
    tx: Prisma.TransactionClient,
    portfolioId: string,
    baseCurrency: string,
    points: NavHistoryPoint[],
    through: string,
  ): Promise<void> {
    if (points.length > 0) {
      await tx.navSnapshot.createMany({
        data: points.map((p) => ({
          portfolioId,
          baseCurrency,
          date: new Date(`${p.date}T00:00:00.000Z`),
          nav: p.nav,
          pnl: p.pnl,
        })),
        skipDuplicates: true,
      });
    }
    await tx.$executeRaw`
      INSERT INTO "nav_snapshot_meta"
        ("portfolioId", "baseCurrency", "computedThrough", "updatedAt")
      VALUES (${portfolioId}, ${baseCurrency}, ${through}::date, NOW())
      ON CONFLICT ("portfolioId", "baseCurrency")
      DO UPDATE SET
        "computedThrough" = GREATEST(
          "nav_snapshot_meta"."computedThrough",
          EXCLUDED."computedThrough"
        ),
        "updatedAt" = NOW()
    `;
  }

  /**
   * The portfolio's base currency. Read on every nav read because snapshot
   * rows are keyed per `(portfolioId, baseCurrency)` (invariant: a NAV
   * value is an amount IN this currency, so one base's rows must never be
   * served under another — a base switch lazily recomputes the new base).
   * One indexed PK lookup.
   */
  private async getBaseCurrency(portfolioId: string): Promise<string> {
    const portfolio = await this.prisma.portfolio.findUniqueOrThrow({
      where: { id: portfolioId },
      select: { currency: true },
    });
    return portfolio.currency;
  }

  /**
   * Earliest UTC calendar day (`YYYY-MM-DD`) on which this portfolio has any
   * event — the min `date` over its (non-deleted) Transaction / Cashflow /
   * FXConversion rows. `null` when the portfolio has no events at all.
   *
   * Used as the `from` bound of the inception-spanning daily NAV sweep that
   * backs the time-weighted return (TWRR): the chain must start from the very
   * first day the portfolio could hold value, so the first NAV>0 anchor is
   * found correctly.
   */
  async earliestEventDay(portfolioId: string): Promise<string | null> {
    return this.earliestEventDayOn(this.prisma, portfolioId);
  }

  /**
   * `earliestEventDay` against a specific client — `this.prisma` for the public
   * pooled read, or the recompute's transaction client when the value must be
   * consistent with the watermark re-read under the per-portfolio lock (so a
   * concurrent mutation+eviction can't desync them and open a hole).
   */
  private async earliestEventDayOn(
    db: Prisma.TransactionClient,
    portfolioId: string,
  ): Promise<string | null> {
    const where = { portfolioId, deletedAt: null };
    const [tx, cf, fx] = await Promise.all([
      db.transaction.aggregate({ where, _min: { date: true } }),
      db.cashflow.aggregate({ where, _min: { date: true } }),
      db.fXConversion.aggregate({ where, _min: { date: true } }),
    ]);
    const dates = [tx._min.date, cf._min.date, fx._min.date].filter(
      (d): d is Date => d !== null,
    );
    if (dates.length === 0) return null;
    return isoDay(dates.reduce((m, d) => (d < m ? d : m), dates[0]));
  }

  /**
   * Per-portfolio backfill-key enumeration (price keys from positions +
   * position currencies). Sole remaining consumer is `getPendingBackfills`
   * (the informational "building price history…" UI hint) — NAV correctness
   * no longer depends on this set since invalidation moved to the
   * event-driven `NavFactEvictionListener`, whose FX reverse-map is
   * deliberately broader (cashflow / fx-conversion / base currencies too).
   */
  private async collectBackfillKeys(portfolioId: string): Promise<string[]> {
    const positions = await this.prisma.position.findMany({
      where: { portfolioId, deletedAt: null },
      select: {
        ticker: true,
        canonicalSymbol: true,
        cryptoAssetId: true,
        assetType: true,
        currency: true,
      },
    });
    const backfillKeys = new Set<string>();
    for (const p of positions) {
      if (p.assetType === 'CRYPTO') {
        if (p.cryptoAssetId) backfillKeys.add(p.cryptoAssetId);
      } else if (p.assetType === 'STOCK') {
        backfillKeys.add(p.canonicalSymbol ?? p.ticker);
      }
      // CUSTOM has no provider-backfilled price key; its currency (below)
      // still rides the FX backfill like any other position's.
      backfillKeys.add(p.currency);
    }
    return [...backfillKeys];
  }

  /**
   * Keys this portfolio depends on whose backfill is not yet complete
   * (status PENDING or IN_PROGRESS). Drives the `pending: [...]` field on
   * `GET /portfolio/nav/history` (design §6.6 part 2) — purely
   * informational: the UI can show "building price history for X…" instead
   * of a blank/zero curve, but the underlying gap policy is unchanged
   * (unknown days are still gapped, never fabricated as 0).
   *
   * If a key appears in `backfill_state` under multiple `assetClass` values
   * with the same `key` string (essentially impossible in practice — USD
   * the currency and "USD" the stock ticker do not coexist — but allowed by
   * the (assetClass, key) PK), every still-unresolved row is returned;
   * duplicates in the UI list are tolerated by design.
   *
   * Scope note: the key set is position-derived plus the base currency —
   * narrower than the eviction listener's broad FX reverse-map (cashflow /
   * fx-conversion currencies). Accepted: this is a UI hint only, NAV
   * correctness does not depend on it, and a cashflow-only currency is
   * always preemptively backfilled anyway (`FxBackfiller.discoverKeys`
   * covers all `SUPPORTED_CURRENCIES`).
   *
   * Empty when every dependent key is DONE / EXHAUSTED, or when the
   * portfolio has no positions / non-USD currencies yet.
   */
  async getPendingBackfills(
    portfolioId: string,
  ): Promise<{ key: string; since: string }[]> {
    // The position-derived keys *plus* the portfolio base currency — a
    // non-USD base requires its FX history for every base-conversion.
    const [backfillKeys, portfolio] = await Promise.all([
      this.collectBackfillKeys(portfolioId),
      this.prisma.portfolio.findUniqueOrThrow({
        where: { id: portfolioId },
        select: { currency: true },
      }),
    ]);
    const allKeys = new Set(backfillKeys);
    if (portfolio.currency !== 'USD') allKeys.add(portfolio.currency);
    // A pure USD-base USD-only portfolio (no FX history needed at all) and
    // no positions yet → no dependent keys → no DB hit.
    if (allKeys.size === 0) return [];
    const rows = await this.prisma.backfillState.findMany({
      where: {
        key: { in: [...allKeys] },
        status: { in: ['PENDING', 'IN_PROGRESS'] },
      },
      select: { key: true, updatedAt: true },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((r) => ({ key: r.key, since: r.updatedAt.toISOString() }));
  }

  // ─── sweep ──────────────────────────────────────────────────────────────

  /**
   * The single-pass NAV sweep over `[fromDate, toDate]`. All reads run on the
   * passed-in `db` client. `getDailyPoints` passes the recompute's transaction
   * client so every read shares that ONE connection (the connection that holds
   * the per-portfolio advisory lock) — never grabbing extra pooled connections
   * while a transaction is open, which would risk pool starvation/deadlock
   * under load. The non-memoized slices (pre-inception / no-events bypass)
   * pass `this.prisma` (pooled, parallel).
   */
  private async computeSeries(
    db: Prisma.TransactionClient,
    portfolioId: string,
    baseCurrency: string,
    fromDate: string,
    toDate: string,
  ): Promise<NavHistoryPoint[]> {
    const [positions, transactions, cashflows, fxConversions] =
      await Promise.all([
        db.position.findMany({
          where: { portfolioId, deletedAt: null },
          select: {
            id: true,
            ticker: true,
            canonicalSymbol: true,
            cryptoAssetId: true,
            assetType: true,
            currency: true,
            // CUSTOM synthetic-series anchor (ADR-51); null for STOCK/CRYPTO.
            manualPrice: true,
            manualPriceUpdatedAt: true,
          },
        }),
        db.transaction.findMany({
          where: { portfolioId, deletedAt: null },
          select: {
            positionId: true,
            type: true,
            date: true,
            createdAt: true,
            quantity: true,
            price: true,
            fees: true,
            amount: true,
          },
        }),
        db.cashflow.findMany({
          where: { portfolioId, deletedAt: null },
          select: { type: true, currency: true, amount: true, date: true },
        }),
        db.fXConversion.findMany({
          where: { portfolioId, deletedAt: null },
          select: {
            date: true,
            fromCurrency: true,
            fromAmount: true,
            toCurrency: true,
            toAmount: true,
            transactionCostCurrency: true,
            transactionCost: true,
          },
        }),
      ]);

    const posMeta: SweepPositionMeta[] = positions.map((p) => ({
      positionId: p.id,
      priceKey: sweepPriceKey(p),
      assetType: p.assetType,
      currency: p.currency,
    }));
    const posById = new Map(posMeta.map((p) => [p.positionId, p]));

    const { stockKeys, cryptoKeys, fxCurrencies } = collectSweepHistoryKeys(
      posMeta,
      baseCurrency,
    );

    const events: SweepEvent[] = [];

    for (const t of transactions) {
      const meta = posById.get(t.positionId);
      if (!meta) continue;
      const date = t.date.toISOString();
      if ((t.type === 'BUY' || t.type === 'SELL') && t.quantity && t.price) {
        events.push({
          kind: 'POSQTY',
          date,
          createdAt: t.createdAt.toISOString(),
          positionId: t.positionId,
          qtyDelta: t.type === 'BUY' ? t.quantity : t.quantity.negated(),
        });
      }
      const cashDelta = transactionCashEffect(t);
      if (!cashDelta.isZero()) {
        events.push({
          kind: 'CASH',
          date,
          currency: meta.currency,
          delta: cashDelta,
          external: null,
        });
      }
    }

    for (const cf of cashflows) {
      if (cf.currency !== 'USD') fxCurrencies.add(cf.currency);
      let delta: Decimal;
      let external: 'IN' | 'OUT' | null = null;
      if (cf.type === 'DEPOSIT') {
        delta = cf.amount;
        external = 'IN';
      } else if (cf.type === 'WITHDRAWAL') {
        delta = cf.amount.negated();
        external = 'OUT';
      } else if (cf.type === 'PROFIT') {
        delta = cf.amount;
      } else if (cf.type === 'COST') {
        delta = cf.amount.negated();
      } else {
        continue;
      }
      events.push({
        kind: 'CASH',
        date: cf.date.toISOString(),
        currency: cf.currency,
        delta,
        external,
      });
    }

    for (const fx of fxConversions) {
      for (const c of [
        fx.fromCurrency,
        fx.toCurrency,
        fx.transactionCostCurrency,
      ]) {
        if (c !== 'USD') fxCurrencies.add(c);
      }
      const date = fx.date.toISOString();
      for (const eff of fxConversionEffects(fx)) {
        events.push({
          kind: 'CASH',
          date,
          currency: eff.currency,
          delta: eff.delta,
          external: null,
        });
      }
    }

    if (stockKeys.size > 0) {
      const splits = await db.stockSplitHistory.findMany({
        where: { ticker: { in: [...stockKeys] } },
        select: { ticker: true, exDate: true, ratio: true },
      });
      for (const s of splits) {
        events.push({
          kind: 'SPLIT',
          date: s.exDate.toISOString(),
          priceKey: s.ticker,
          ratio: s.ratio,
        });
      }
    }

    const { priceAt, fxUsdAt } = await this.loadHistoryResolvers(
      db,
      { stockKeys, cryptoKeys, fxCurrencies },
      fromDate,
      toDate,
    );

    return sweepNavSeries({
      fromDate,
      toDate,
      baseCurrency,
      positions: posMeta,
      events,
      priceAt: withCustomPrices(
        buildCustomPriceResolvers(positions, transactions),
        priceAt,
      ),
      fxUsdAt,
    });
  }

  /**
   * Build nearest-prior `priceAt` / `fxUsdAt` resolvers for a set of price keys
   * and FX currencies over `[fromDate, toDate]` — the single, shared way both
   * the portfolio sweep (`computeSeries`) and the tag-basket sweep
   * (`computeBasketSeries`) load history, so the suffix-load-with-seed rule
   * cannot drift between them.
   *
   * PRICE history (stock + crypto) is loaded only for the requested window
   * `[fromDate, toDate]` PLUS one "seed" row per key — the latest close strictly
   * before `fromDate`. The seed is what the nearest-prior resolver carries
   * forward to value `fromDate` itself when the most recent actual close fell on
   * a stale/holiday day before the window. This lets a *suffix* recompute load
   * just the tail instead of dragging the whole inception→toDate price series.
   *
   * FX history is deliberately loaded in FULL (`<= toBound`, no lower bound and
   * no seed). Reason: the pnl baseline (`netContribBase` for the portfolio, the
   * basket contribution for a tag) converts each external flow at ITS OWN date's
   * FX, and a flow can predate the window by years. A single seed row before
   * `fromDate` would resolve such a past flow at the wrong (too-recent) rate —
   * or, with no row on/before the flow date, null it and gap the entire suffix.
   * FX is the small table (a handful of currencies; none for a USD-only
   * portfolio), so loading it whole sidesteps that hazard at negligible cost.
   */
  private async loadHistoryResolvers(
    db: Prisma.TransactionClient,
    keys: {
      stockKeys: Set<string>;
      cryptoKeys: Set<string>;
      fxCurrencies: Set<string>;
    },
    fromDate: string,
    toDate: string,
  ): Promise<{
    priceAt: (key: string, day: string) => Decimal | null;
    fxUsdAt: (currency: string, day: string) => Decimal | null;
  }> {
    const { stockKeys, cryptoKeys, fxCurrencies } = keys;
    const fromBound = new Date(`${fromDate}T00:00:00.000Z`);
    const toBound = new Date(`${toDate}T23:59:59.999Z`);
    const [stockRows, cryptoRows, fxRows, stockSeed, cryptoSeed] =
      await Promise.all([
        stockKeys.size > 0
          ? db.stockPriceHistory.findMany({
              where: {
                ticker: { in: [...stockKeys] },
                date: { gte: fromBound, lte: toBound },
              },
              select: { ticker: true, date: true, close: true },
            })
          : Promise.resolve([]),
        cryptoKeys.size > 0
          ? db.cryptoPriceHistory.findMany({
              where: {
                cryptoAssetId: { in: [...cryptoKeys] },
                date: { gte: fromBound, lte: toBound },
              },
              select: { cryptoAssetId: true, date: true, priceUsd: true },
            })
          : Promise.resolve([]),
        fxCurrencies.size > 0
          ? db.fxRateHistory.findMany({
              where: {
                quote: { in: [...fxCurrencies] },
                date: { lte: toBound },
              },
              select: { quote: true, date: true, rate: true },
            })
          : Promise.resolve([]),
        this.priceSeed(
          db,
          'stock_price_history',
          'ticker',
          'close',
          [...stockKeys],
          fromBound,
        ),
        this.priceSeed(
          db,
          'crypto_price_history',
          'cryptoAssetId',
          'priceUsd',
          [...cryptoKeys],
          fromBound,
        ),
      ]);

    const priceResolver = buildResolver([
      ...stockRows.map((r) => ({
        key: r.ticker,
        day: isoDay(r.date),
        value: r.close,
      })),
      ...cryptoRows.map((r) => ({
        key: r.cryptoAssetId,
        day: isoDay(r.date),
        value: r.priceUsd,
      })),
      ...stockSeed.map((r) => ({
        key: r.key,
        day: isoDay(r.date),
        value: r.value,
      })),
      ...cryptoSeed.map((r) => ({
        key: r.key,
        day: isoDay(r.date),
        value: r.value,
      })),
    ]);
    const fxResolver = buildResolver(
      fxRows.map((r) => ({
        key: r.quote,
        day: isoDay(r.date),
        value: r.rate,
      })),
    );

    return {
      priceAt: (key, day) => priceResolver(key, day),
      fxUsdAt: (currency, day) => fxResolver(currency, day),
    };
  }

  /**
   * The single-pass tag-basket sweep over `[fromDate, toDate]` for the positions
   * carrying `tagId`. Mirrors `computeSeries` but trimmed to a basket's two flow
   * kinds: a BUY funds it (+cost), a SELL drains it (−proceeds) — there is no
   * cash, deposit/withdrawal, FX-conversion or PROFIT/COST. Contributions reuse
   * `transactionCashEffect` (negated: cash that leaves the wallet on a BUY enters
   * the basket) so the cost/fee formula cannot drift from the live portfolio.
   * DIVIDEND/OTHERS realised income IS included as an INCOME event (amount =
   * `transactionCashEffect` = +amount, the same internal-gain treatment the
   * portfolio sweep gives it) — added to pnl, never to the gross-exposure nav, so
   * the basket return is TOTAL return (price + FX + journaled income, net of
   * fees), matching the now-total-return benchmark lines (ADR-47). Unjournaled dividends remain a documented limitation.
   */
  private async computeBasketSeries(
    db: Prisma.TransactionClient,
    portfolioId: string,
    baseCurrency: string,
    tagId: string,
    fromDate: string,
    toDate: string,
  ): Promise<BasketHistoryPoint[]> {
    const positions = await db.position.findMany({
      where: { portfolioId, deletedAt: null, tags: { has: tagId } },
      select: {
        id: true,
        ticker: true,
        canonicalSymbol: true,
        cryptoAssetId: true,
        assetType: true,
        currency: true,
        // CUSTOM synthetic-series anchor (ADR-51); null for STOCK/CRYPTO.
        manualPrice: true,
        manualPriceUpdatedAt: true,
      },
    });
    if (positions.length === 0) return [];

    const posMeta: SweepPositionMeta[] = positions.map((p) => ({
      positionId: p.id,
      priceKey: sweepPriceKey(p),
      assetType: p.assetType,
      currency: p.currency,
    }));
    const posById = new Map(posMeta.map((p) => [p.positionId, p]));
    const positionIds = posMeta.map((p) => p.positionId);

    const { stockKeys, cryptoKeys, fxCurrencies } = collectSweepHistoryKeys(
      posMeta,
      baseCurrency,
    );

    // These three reads depend only on the positions (not on each other), and
    // this path recomputes on every request (no snapshot memoization), so batch
    // them — mirrors `computeSeries`, which also batches its independent reads.
    const [transactions, splits, resolvers] = await Promise.all([
      db.transaction.findMany({
        where: { positionId: { in: positionIds }, deletedAt: null },
        select: {
          positionId: true,
          type: true,
          date: true,
          createdAt: true,
          quantity: true,
          price: true,
          fees: true,
          amount: true,
        },
      }),
      stockKeys.size > 0
        ? db.stockSplitHistory.findMany({
            where: { ticker: { in: [...stockKeys] } },
            select: { ticker: true, exDate: true, ratio: true },
          })
        : Promise.resolve([]),
      this.loadHistoryResolvers(
        db,
        { stockKeys, cryptoKeys, fxCurrencies },
        fromDate,
        toDate,
      ),
    ]);

    const events: BasketEvent[] = [];
    for (const t of transactions) {
      const meta = posById.get(t.positionId);
      if (!meta) continue;
      const date = t.date.toISOString();
      if (t.type === 'DIVIDEND' || t.type === 'OTHERS') {
        // Journaled realised income on a basket position. `transactionCashEffect`
        // returns +amount for DIVIDEND/OTHERS — the SAME internal-gain treatment
        // the portfolio sweep gives them (a non-external CASH delta into NAV) — so
        // the basket total return cannot drift from the whole-portfolio line. It
        // lands in pnl only (an INCOME event), never in the gross-exposure nav.
        events.push({
          kind: 'INCOME',
          date,
          currency: meta.currency,
          amount: transactionCashEffect(t),
        });
        continue;
      }
      if ((t.type !== 'BUY' && t.type !== 'SELL') || !t.quantity || !t.price) {
        continue;
      }
      events.push({
        kind: 'POSQTY',
        date,
        createdAt: t.createdAt.toISOString(),
        positionId: t.positionId,
        qtyDelta: t.type === 'BUY' ? t.quantity : t.quantity.negated(),
        price: t.price,
        currency: meta.currency,
      });
      // Contribution = money into the basket. `transactionCashEffect` is the
      // wallet delta (BUY −cost, SELL +proceeds); negate it → BUY +cost, SELL
      // −proceeds, in the position's own currency (converted at own-date FX in
      // the sweep). Fees are folded into cost/proceeds (a real cost) — so the
      // basket return is price + FX **net of trading fees**.
      events.push({
        kind: 'CONTRIB',
        date,
        currency: meta.currency,
        amount: transactionCashEffect(t).negated(),
      });
    }
    for (const s of splits) {
      events.push({
        kind: 'SPLIT',
        date: s.exDate.toISOString(),
        priceKey: s.ticker,
        ratio: s.ratio,
      });
    }

    return sweepBasketSeries({
      fromDate,
      toDate,
      baseCurrency,
      positions: posMeta,
      events,
      priceAt: withCustomPrices(
        buildCustomPriceResolvers(positions, transactions),
        resolvers.priceAt,
      ),
      fxUsdAt: resolvers.fxUsdAt,
    });
  }

  /**
   * The single "seed" price per key: the latest `*_price_history` row STRICTLY
   * before `before`. The nearest-prior resolver carries it forward to value the
   * first day of a suffix window when the most recent actual close fell on a
   * stale/holiday day before the window — so a suffix recompute never has to
   * load the full inception→window price series.
   *
   * Do NOT add a lower date bound to make chunks prune. The contract is "the
   * latest row strictly before X, however far back": a delisted, illiquid or
   * partly backfilled ticker can have its last close far in the past, and a
   * fixed bound would return no seed and leave gaps. Chunk count is kept low
   * by the 1-year hypertable interval instead (DEPLOY.md §7b).
   *
   * One row per key via Postgres `DISTINCT ON`. (The auto-created hypertable
   * index is on `date DESC` alone, ADR-16 — not `(key, date)` — so the planner
   * sorts/groups rather than walking the index; fine here, this is a cold path
   * over the small per-portfolio key set.) `table` / `keyCol` / `valueCol` are
   * compile-time string-literal constants (never user input), so embedding them
   * with `Prisma.raw` is injection-safe; the keys and the date bound are
   * parameterised. The `< before` bound matches the tail load's `>= fromBound`
   * exactly, so the boundary day is loaded once (tail only), never duplicated
   * and never skipped.
   */
  private priceSeed(
    db: Prisma.TransactionClient,
    table: 'stock_price_history' | 'crypto_price_history',
    keyCol: 'ticker' | 'cryptoAssetId',
    valueCol: 'close' | 'priceUsd',
    keys: string[],
    before: Date,
  ): Promise<{ key: string; date: Date; value: Decimal }[]> {
    if (keys.length === 0) return Promise.resolve([]);
    const keyRef = Prisma.raw(`"${keyCol}"`);
    const tableRef = Prisma.raw(`"${table}"`);
    const valueRef = Prisma.raw(`"${valueCol}"`);
    return db.$queryRaw<{ key: string; date: Date; value: Decimal }[]>`
      SELECT DISTINCT ON (${keyRef})
             ${keyRef} AS "key", "date", ${valueRef} AS "value"
      FROM ${tableRef}
      WHERE ${keyRef} IN (${Prisma.join(keys)})
        AND "date" < ${before}
      ORDER BY ${keyRef}, "date" DESC
    `;
  }
}
