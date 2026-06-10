import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { serializeDecimal } from '../common/decimal';
import { Decimal, ZERO } from './calculators/decimal';
import {
  buildNearestPriorResolver as buildResolver,
  isoDay,
} from '../common/nearest-prior-resolver';
import {
  NavHistoryPoint,
  SweepEvent,
  SweepPositionMeta,
  sweepNavSeries,
  convertToBaseUsdPivot,
} from './calculators/nav-sweep';
import {
  transactionCashEffect,
  fxConversionEffects,
} from './write-hooks/cash-effect';
import { acquirePortfolioSnapshotLock } from './write-hooks/nav-snapshot-evict';

const CACHE_TTL_SECONDS = 6 * 60 * 60; // bound for abandoned keys; versions guarantee correctness
// ~100y guard: only rejects clearly-pathological ranges (a malformed/abuse
// request), not a legitimate long history. A real user with 20y of trades +
// 20y of pre-history is well within this; raise it if that ever changes.
const MAX_RANGE_DAYS = 100 * 366;
const DEFAULT_WINDOW_DAYS = 365;

type SerializedPoint = { date: string; nav: string; pnl: string };

/**
 * Strictly parse a `YYYY-MM-DD` query param. Rejects not only bad shape but
 * also well-formed-but-invalid calendar dates (e.g. `2026-02-31`,
 * `2026-13-01`) — those would otherwise slip past a regex and later make
 * `new Date(...).toISOString()` throw a RangeError (a 500 instead of a 400).
 */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseDay(value: string, label: 'from' | 'to'): string {
  if (!DAY_RE.test(value)) {
    throw new BadRequestException(`\`${label}\` must be YYYY-MM-DD`);
  }
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || isoDay(d) !== value) {
    throw new BadRequestException(`\`${label}\` is not a valid calendar date`);
  }
  return value;
}

/** Step a `YYYY-MM-DD` day ±1 UTC calendar day. */
function shiftIsoDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return isoDay(d);
}
const nextIsoDay = (day: string): string => shiftIsoDay(day, 1);
const prevIsoDay = (day: string): string => shiftIsoDay(day, -1);
/** ISO `YYYY-MM-DD` strings sort lexically, so min/max is a plain compare. */
const minDay = (a: string, b: string): string => (a < b ? a : b);
const maxDay = (a: string, b: string): string => (a > b ? a : b);

/**
 * Historical NAV sweep + endpoint backing (design §6.3 / §6.5).
 *
 * One single-pass sweep per request (cold path, O(events + days × positions)).
 * The result is cached in Redis under a key embedding a precise mutation
 * version and a precise fact version (user's locked decision). Any qualifying
 * change shifts the key, so the next fetch is an automatic miss → one fresh
 * single-pass recompute. No explicit invalidate, no incremental splice
 * (§6.5): the sweep is path-dependent, a full recompute reproduces identical
 * untouched points anyway.
 *
 *  - Mutation version: max(updatedAt)+count over the portfolio's
 *    Transaction / Cashflow / FXConversion / Position (the `@updatedAt`
 *    columns added in 20260518…_add_updatedat… make every create/edit/
 *    soft-delete bump it with zero write-path code).
 *  - Fact version: max(updatedAt)+count over the backfill_state rows for the
 *    user's price/FX keys, plus the corporate_actions count for the user's
 *    stock tickers — so a late split or a backfilled-earlier day correctly
 *    changes past NAV (design §6.5 / §9.8).
 */
@Injectable()
export class NavHistoryService {
  private readonly logger = new Logger(NavHistoryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * Resolve and validate the `[from, to]` window. Defaults: `to` = today
   * (UTC), `from` = 365 days back. Both inclusive, `YYYY-MM-DD`.
   */
  resolveRange(
    from?: string,
    to?: string,
  ): { fromDate: string; toDate: string } {
    const today = isoDay(new Date());
    const toDate = parseDay(to ?? today, 'to');
    // A future `to` is meaningless for a *historical* curve (and would only
    // produce gapped days). Reject rather than silently clamp.
    if (toDate > today) {
      throw new BadRequestException('`to` cannot be in the future');
    }
    let fromDate: string;
    if (from) {
      fromDate = parseDay(from, 'from');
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

  async getNavHistory(
    portfolioId: string,
    fromDate: string,
    toDate: string,
  ): Promise<SerializedPoint[]> {
    const [baseCurrency, mv, fvKeys] = await Promise.all([
      this.getBaseCurrency(portfolioId),
      this.mutationVersion(portfolioId),
      this.collectFactKeys(portfolioId),
    ]);
    const fv = await this.factVersion(fvKeys);

    // `baseCurrency` MUST be part of the key: the cached points are amounts in
    // that currency, yet a base-currency switch bumps neither the mutation nor
    // the fact version. Omitting it lets a value computed under one base be
    // served verbatim under another — off by the FX factor — corrupting the
    // curve (and, via getNavOnDate, the YTD opening anchor). See ADR-32.
    const cacheKey = `navhist:${portfolioId}:${baseCurrency}:${fromDate}:${toDate}:${mv}:${fv}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as SerializedPoint[];
      } catch {
        this.logger.warn(
          `Corrupt nav-history cache for ${cacheKey}; recomputing`,
        );
      }
    }

    const points = await this.computeSeries(
      this.prisma,
      portfolioId,
      baseCurrency,
      fromDate,
      toDate,
    );
    const serialized: SerializedPoint[] = points.map((p) => ({
      date: p.date,
      nav: serializeDecimal(p.nav),
      pnl: serializeDecimal(p.pnl),
    }));
    await this.redis.set(
      cacheKey,
      JSON.stringify(serialized),
      CACHE_TTL_SECONDS,
    );
    return serialized;
  }

  /**
   * NAV in base currency on a single calendar day (`YYYY-MM-DD`), or `null`
   * when that day is a §6.3 gap (a held position with no price/FX yet, or an
   * unconvertible past contribution) — the caller must treat `null` as
   * "cannot honestly value", never as 0.
   *
   * Backs the true calendar-YTD metric (§6.4): the opening NAV @ 1 Jan is the
   * first XIRR inflow. Cached in Redis under the same precise mutation+fact
   * version key scheme as the equity curve. Trade-off (accepted at the
   * ~100-concurrent target, CLAUDE.md scalability rule 11): a steady-state
   * `/portfolio/nav` read is one extra Redis GET, but because *any* portfolio
   * write bumps the mutation version, the first `/portfolio/nav` after a write
   * pays one cold O(events + days×positions) sweep here. That post-write cold
   * cost is the explicit price of not maintaining a dedicated NAV-snapshot
   * table; revisit with a snapshot table only if profiling shows it hot.
   */
  async getNavOnDate(
    portfolioId: string,
    day: string,
  ): Promise<Decimal | null> {
    const [baseCurrency, mv, fvKeys] = await Promise.all([
      this.getBaseCurrency(portfolioId),
      this.mutationVersion(portfolioId),
      this.collectFactKeys(portfolioId),
    ]);
    const fv = await this.factVersion(fvKeys);

    // `baseCurrency` in the key for the same reason as the equity curve above
    // (ADR-32): this single-day NAV is the YTD opening anchor, and a stale
    // cross-currency value here is exactly the bug that made YTD explode after
    // a base-currency change.
    const cacheKey = `navday:${portfolioId}:${baseCurrency}:${day}:${mv}:${fv}`;
    const cached = await this.redis.get(cacheKey);
    if (cached !== null) {
      // Empty string is the cached sentinel for a §6.3 gap (distinct from a
      // genuine "0" NAV, which serializes to a non-empty decimal string).
      return cached === '' ? null : new Decimal(cached);
    }

    const points = await this.computeSeries(
      this.prisma,
      portfolioId,
      baseCurrency,
      day,
      day,
    );
    const nav = points.length > 0 ? points[0].nav : null;
    await this.redis.set(
      cacheKey,
      nav === null ? '' : serializeDecimal(nav),
      CACHE_TTL_SECONDS,
    );
    return nav;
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
   * Redis nav cache (the Redis path is removed in a later phase).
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
    const earliest = await this.earliestEventDay(portfolioId);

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
    const meta = await this.prisma.navSnapshotMeta.findUnique({
      where: {
        portfolioId_baseCurrency: { portfolioId, baseCurrency },
      },
      select: { computedThrough: true },
    });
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
      await this.prisma.$transaction(
        async (tx) => {
          await acquirePortfolioSnapshotLock(tx, portfolioId);

          const earliestLocked = await this.earliestEventDayOn(tx, portfolioId);
          if (earliestLocked === null || to < earliestLocked) return;
          const metaLocked = await tx.navSnapshotMeta.findUnique({
            where: { portfolioId_baseCurrency: { portfolioId, baseCurrency } },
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
          await this.persistSnapshots(tx, portfolioId, baseCurrency, fresh, to);
        },
        { timeout: 30_000 },
      );
    }

    const memoFrom = maxDay(from, earliest);
    const rows = await this.prisma.navSnapshot.findMany({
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
    });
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
   * The portfolio's base currency. Read on every nav-cache lookup because it
   * is part of the cache key (ADR-32) — cached NAV values are amounts in this
   * currency, and a base-currency switch bumps no other version component, so
   * the key must carry it or one base's value would be served under another.
   * One indexed PK lookup, in the same parallel batch as the version reads.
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

  // ─── version components ─────────────────────────────────────────────────

  private async mutationVersion(portfolioId: string): Promise<string> {
    // No deletedAt filter: a soft-delete is a Prisma update, so it bumps
    // updatedAt — and we *want* a delete to shift the version.
    const where = { portfolioId };
    const [tx, cf, fx, pos] = await Promise.all([
      this.prisma.transaction.aggregate({
        where,
        _max: { updatedAt: true },
        _count: true,
      }),
      this.prisma.cashflow.aggregate({
        where,
        _max: { updatedAt: true },
        _count: true,
      }),
      this.prisma.fXConversion.aggregate({
        where,
        _max: { updatedAt: true },
        _count: true,
      }),
      this.prisma.position.aggregate({
        where,
        _max: { updatedAt: true },
        _count: true,
      }),
    ]);
    const stamp = (agg: {
      _max: { updatedAt: Date | null };
      _count: number;
    }): string => `${agg._max.updatedAt?.getTime() ?? 0}.${agg._count}`;
    return [stamp(tx), stamp(cf), stamp(fx), stamp(pos)].join('-');
  }

  private async collectFactKeys(portfolioId: string): Promise<{
    backfillKeys: string[];
    stockTickers: string[];
  }> {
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
    const stockTickers = new Set<string>();
    const backfillKeys = new Set<string>();
    for (const p of positions) {
      if (p.assetType === 'CRYPTO') {
        if (p.cryptoAssetId) backfillKeys.add(p.cryptoAssetId);
      } else {
        const key = p.canonicalSymbol ?? p.ticker;
        stockTickers.add(key);
        backfillKeys.add(key);
      }
      backfillKeys.add(p.currency);
    }
    return {
      backfillKeys: [...backfillKeys],
      stockTickers: [...stockTickers],
    };
  }

  /**
   * Keys this portfolio depends on whose backfill is not yet complete
   * (status PENDING or IN_PROGRESS). Drives the `pending: [...]` field on
   * `GET /portfolio/nav/history` (design §6.6 part 2) — purely
   * informational: the UI can show "building price history for X…" instead
   * of a blank/zero curve, but the underlying gap policy is unchanged
   * (unknown days are still gapped, never fabricated as 0).
   *
   * Re-uses the same per-portfolio key enumeration the sweep / fact-version
   * already does, so the "what's tracked" definition stays in one place. If
   * a key appears in `backfill_state` under multiple `assetClass` values
   * with the same `key` string (essentially impossible in practice — USD
   * the currency and "USD" the stock ticker do not coexist — but allowed by
   * the (assetClass, key) PK), every still-unresolved row is returned;
   * duplicates in the UI list are tolerated by design.
   *
   * Empty when every dependent key is DONE / EXHAUSTED, or when the
   * portfolio has no positions / non-USD currencies yet.
   */
  async getPendingBackfills(
    portfolioId: string,
  ): Promise<{ key: string; since: string }[]> {
    // We need the same dependent-keys set the sweep/version cares about,
    // *plus* the portfolio base currency. A non-USD base requires its FX
    // history for every base-conversion, but `collectFactKeys` doesn't
    // currently track it (`factVersion` doesn't either — a separate, low-
    // impact latent gap left out of this commit's scope on purpose so the
    // cache-hit fast path on `getNavHistory` / `getNavOnDate` keeps its
    // "no extra DB call" invariant).
    const [{ backfillKeys }, portfolio] = await Promise.all([
      this.collectFactKeys(portfolioId),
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

  private async factVersion(keys: {
    backfillKeys: string[];
    stockTickers: string[];
  }): Promise<string> {
    const [bf, ca] = await Promise.all([
      this.prisma.backfillState.aggregate({
        where: { key: { in: keys.backfillKeys } },
        _max: { updatedAt: true },
        _count: true,
      }),
      this.prisma.corporateAction.count({
        where: { ticker: { in: keys.stockTickers } },
      }),
    ]);
    return `${bf._max.updatedAt?.getTime() ?? 0}.${bf._count}.${ca}`;
  }

  // ─── sweep ──────────────────────────────────────────────────────────────

  /**
   * The single-pass NAV sweep over `[fromDate, toDate]`. All reads run on the
   * passed-in `db` client. `getDailyPoints` passes the recompute's transaction
   * client so every read shares that ONE connection (the connection that holds
   * the per-portfolio advisory lock) — never grabbing extra pooled connections
   * while a transaction is open, which would risk pool starvation/deadlock
   * under load. The Redis-cached callers pass `this.prisma` (pooled, parallel).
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
      priceKey:
        p.assetType === 'CRYPTO'
          ? (p.cryptoAssetId ?? p.ticker)
          : (p.canonicalSymbol ?? p.ticker),
      assetType: p.assetType,
      currency: p.currency,
    }));
    const posById = new Map(posMeta.map((p) => [p.positionId, p]));

    const stockKeys = new Set<string>();
    const cryptoKeys = new Set<string>();
    const fxCurrencies = new Set<string>();
    if (baseCurrency !== 'USD') fxCurrencies.add(baseCurrency);
    for (const p of posMeta) {
      if (p.assetType === 'CRYPTO') cryptoKeys.add(p.priceKey);
      else {
        stockKeys.add(p.priceKey);
        if (p.currency !== 'USD') fxCurrencies.add(p.currency);
      }
    }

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
      const splits = await db.corporateAction.findMany({
        where: { ticker: { in: [...stockKeys] }, type: 'SPLIT' },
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

    // Suffix-capable history load (design §6.5 — NAV snapshot store enabler).
    //
    // PRICE history (stock + crypto) is loaded only for the requested window
    // `[fromDate, toDate]` PLUS one "seed" row per key — the latest close
    // strictly before `fromDate`. The seed is what the nearest-prior resolver
    // carries forward to value `fromDate` itself when the most recent actual
    // close fell on a stale/holiday day before the window. This lets a *suffix*
    // recompute load just the tail instead of dragging the whole
    // inception→toDate price series (the snapshot store's whole point — and an
    // incidental win for the existing 365-day equity curve, which used to
    // over-load the entire pre-window history too).
    //
    // FX history is deliberately loaded in FULL (`<= toBound`, no lower bound
    // and no seed). Reason: `netContribBase` (the pnl baseline) converts every
    // external DEPOSIT/WITHDRAWAL at ITS OWN date's FX, and a flow can predate
    // the window by years. A single seed row before `fromDate` would resolve
    // such a past flow at the wrong (too-recent) rate — or, with no row on/
    // before the flow date, null it and gap the entire suffix. FX is the small
    // table (a handful of currencies; none for a USD-only portfolio), so
    // loading it whole sidesteps that hazard at negligible cost. Persisting the
    // netContribBase carry-in to also shrink the FX load is a documented future
    // optimisation (see the NAV snapshot store ADR).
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

    return sweepNavSeries({
      fromDate,
      toDate,
      baseCurrency,
      positions: posMeta,
      events,
      priceAt: (key, day) => priceResolver(key, day),
      fxUsdAt: (currency, day) => fxResolver(currency, day),
    });
  }

  /**
   * The single "seed" price per key: the latest `*_price_history` row STRICTLY
   * before `before`. The nearest-prior resolver carries it forward to value the
   * first day of a suffix window when the most recent actual close fell on a
   * stale/holiday day before the window — so a suffix recompute never has to
   * load the full inception→window price series.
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
  ): Promise<{ key: string; date: Date; value: Prisma.Decimal }[]> {
    if (keys.length === 0) return Promise.resolve([]);
    const keyRef = Prisma.raw(`"${keyCol}"`);
    const tableRef = Prisma.raw(`"${table}"`);
    const valueRef = Prisma.raw(`"${valueCol}"`);
    return db.$queryRaw<{ key: string; date: Date; value: Prisma.Decimal }[]>`
      SELECT DISTINCT ON (${keyRef})
             ${keyRef} AS "key", "date", ${valueRef} AS "value"
      FROM ${tableRef}
      WHERE ${keyRef} IN (${Prisma.join(keys)})
        AND "date" < ${before}
      ORDER BY ${keyRef}, "date" DESC
    `;
  }
}
