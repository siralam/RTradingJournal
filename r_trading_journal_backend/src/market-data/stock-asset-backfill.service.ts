import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from './stock-asset.service';
import {
  FinnhubProvider,
  StockSymbolListing,
} from './providers/finnhub.provider';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import type { FinnhubSlot } from './finnhub-rate-limiter.service';
import { isStockLikeType } from './stock-symbol-types';

// Let the app finish booting before the first sweep (mirrors the historical
// BackfillService) — also satisfies the "names appear a few minutes after a
// restart" expectation: the startup sweep reconciles + fills existing rows.
const FIRST_RUN_DELAY_MS = 30_000;
// FILL (name IS NULL) batch — small: nulls are rare in steady state (new
// positions self-register at create) and this query is served by the partial
// index, so it stays cheap on startup + every daily run.
const FILL_BATCH = 50;
// REFRESH (re-check ALL rows for renames) batch — larger, because the daily run
// rotates the WHOLE table over ⌈total ÷ REFRESH_BATCH⌉ days (oldest-checked
// first). 500/day re-checks a typical user's whole holding in one run and keeps
// the global rotation to ~weeks at large scale — acceptable for a rare,
// cosmetic company rename. Sequential Yahoo calls, so this bounds the daily
// run's duration too.
const REFRESH_BATCH = 500;

// US-universe enumeration. The seeded Exchange whose full symbol list
// the daily off-hours job pulls. Finnhub's free tier bulk-lists US only.
// Rejected: per-symbol enrichment (thousands of calls over many windows; the
// bulk endpoint returns everything in ONE call); a weekly run with a ">5 days"
// age gate (daily is cheap, and an age gate would make every Friday fall back
// to Finnhub). Rows are insert-only, so a delisted symbol is never removed; it
// just stops pricing, which is harmless.
const ENUMERATION_EXCHANGE_CODE = 'US';
// The daily enumeration is ONE `/stock/symbol` call on the lowest-priority
// `bulk` lane. On a quiet off-hours window it lands immediately; a concurrent
// import could momentarily hold the lane, so poll briefly for a slot before
// giving up. No partial state on give-up — the createMany is idempotent and
// tomorrow's run self-heals.
const BULK_SLOT_MAX_WAIT_MS = 2 * 60_000;
const BULK_SLOT_POLL_MS = 3_000;
// Chunk the insert so a growing universe never approaches Postgres's 65535
// bind-parameter ceiling. Prisma binds ~7 params per row here (the 4 supplied
// columns PLUS the client-generated `id` and the `createdAt`/`updatedAt`
// defaults), so 5000 rows ≈ 35k params — comfortably under the ceiling. If you
// raise this, budget ~7 params/row, NOT 4.
const ENUMERATION_INSERT_CHUNK = 5_000;

/**
 * Background maintenance for `StockAsset` display names, modeled on
 * `historical-data/backfill.service.ts` (startup trigger + cron + single-instance
 * `isProcessing` guard), but simpler: a `name IS NULL` row IS the pending marker
 * — no separate state table. `nameCheckedAt` records the last fetch attempt and
 * drives a rotating queue (oldest-checked first, NULLS first).
 *
 * A sweep has up to two steps (selected by `sweep` opts):
 *   1. **reconcile** — create `StockAsset` rows (name=null) for live stock-position
 *      symbols that lack one. Covers positions created BEFORE this feature + any
 *      whose synchronous create-time register failed. An anti-join returns only
 *      the missing set (empty in steady state).
 *   2. **processNames** — (re-)fetch names from Yahoo for a bounded batch:
 *      `refreshAll=false` (fill) hits only `name IS NULL` rows; `refreshAll=true`
 *      (daily) re-checks ALL rows so a company RENAME eventually propagates
 *      (StockAsset facts are NOT immutable). A symbol Yahoo can't resolve stays
 *      NULL (gap policy) and rotates to the back.
 *
 * Triggers: a startup sweep (reconcile + fill) for prompt names after a restart,
 * and a daily cron (reconcile + refreshAll) for self-heal + rename refresh.
 * Unlike the price backfill there is NO market-hours gate — a company name is
 * not market-dependent.
 */
@Injectable()
export class StockAssetBackfillService implements OnModuleInit {
  private readonly logger = new Logger(StockAssetBackfillService.name);
  // Guards the name-refresh sweep against re-entry (a slow sweep + the next tick).
  private isProcessing = false;
  // Separate re-entry guard for the daily enumeration. Deliberately NOT shared
  // with `isProcessing`: the two jobs are disjoint (enumeration INSERTs new rows,
  // the sweep UPDATEs existing ones — MVCC-safe to interleave) and hit DIFFERENT
  // providers (Finnhub `bulk` lane vs Yahoo), so mutual exclusion would be a false
  // coupling that silently cancels one job for a day if their schedules ever meet.
  private isEnumerating = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockAsset: StockAssetService,
    private readonly finnhub: FinnhubProvider,
    private readonly rateLimiter: FinnhubRateLimiterService,
  ) {}

  onModuleInit() {
    // Startup: reconcile (heal any missing rows) + fill ONLY the pending
    // (name IS NULL) rows — cheap, so names appear within minutes of a restart
    // without re-fetching every already-named symbol on each boot.
    setTimeout(() => {
      void this.sweep({ reconcile: true, refreshAll: false });
    }, FIRST_RUN_DELAY_MS);
  }

  // Daily 04:33 UTC. Off the historical backfill's `:02`-of-every-6h slots —
  // that job also pulls Yahoo, so a different minute avoids contending on the
  // shared Yahoo concurrency limiter. Also outside US market hours. (The
  // crypto-asset refresh at 03:00 uses CoinGecko, not Yahoo, so it wouldn't
  // contend even if the clocks lined up.) Does the heavier maintenance once a day:
  //   - reconcile — self-heal StockAsset rows for any position whose synchronous
  //     create-time register failed (so it no longer needs a restart);
  //   - refreshAll — re-check names for EVERY row (not just nulls) so a company
  //     RENAME eventually propagates (StockAsset facts are not immutable).
  @Cron('33 4 * * *', { timeZone: 'UTC' })
  async handleDailyMaintenance() {
    await this.sweep({ reconcile: true, refreshAll: true });
  }

  // Daily 22:00 UTC — the off-hours US symbol-universe enumeration. The
  // US cash session is closed, HK is ~06:00 (asleep), and this is clear of the
  // 03:00–04:33 UTC daily-cron cluster + the historical-backfill :02 slots. Pulls
  // the WHOLE US universe in ONE `/stock/symbol` call on the lowest-priority
  // `bulk` lane and inserts newly-listed symbols; existing NAMES are untouched
  // (the 04:33 name-refresh sweep owns them), while dotted rows get the
  // venue reconciliation (see `enumerateUsUniverse`). This is what makes the
  // DB search fallback complete for US and stops hammering Finnhub for
  // every never-before-seen ticker.
  @Cron('0 22 * * *', { timeZone: 'UTC' })
  async handleDailyEnumeration() {
    await this.enumerateUsUniverse();
  }

  /**
   * @param opts.reconcile  create StockAsset rows for live stock-position
   *   symbols that lack one (anti-join over Position).
   * @param opts.refreshAll re-check names for ALL rows (rename refresh) rather
   *   than only `name IS NULL` (fill).
   */
  async sweep(opts: {
    reconcile: boolean;
    refreshAll: boolean;
  }): Promise<void> {
    if (this.isProcessing) {
      this.logger.debug('Previous StockAsset sweep still running — skipping');
      return;
    }
    this.isProcessing = true;
    try {
      if (opts.reconcile) await this.reconcileMissingRows();
      await this.processNames(opts.refreshAll);
    } catch (err) {
      this.logger.error(
        `StockAsset backfill sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Create `StockAsset` rows (name=null) for every live stock-position symbol
   * that has no row yet, seeded with the position's exchange + currency. Uses an
   * anti-join so only the MISSING set is returned (cheap — empty once reconciled
   * and new positions self-register at create). `createMany skipDuplicates`
   * keeps it idempotent against a concurrent synchronous create.
   */
  private async reconcileMissingRows(): Promise<void> {
    const rows = await this.prisma.$queryRaw<
      { key: string; exchangeId: string | null; currency: string | null }[]
    >`
      SELECT DISTINCT
        COALESCE(NULLIF(p."canonicalSymbol", ''), p.ticker) AS key,
        p."exchangeId" AS "exchangeId",
        p.currency AS currency
      FROM "Position" p
      LEFT JOIN "stock_assets" sa
        ON sa."canonicalSymbol" = COALESCE(NULLIF(p."canonicalSymbol", ''), p.ticker)
      WHERE p."deletedAt" IS NULL
        AND p."assetType" = 'STOCK'
        AND sa.id IS NULL
        AND COALESCE(NULLIF(p."canonicalSymbol", ''), p.ticker) IS NOT NULL
      ORDER BY key, "exchangeId", currency
    `;
    if (rows.length === 0) return;

    // DISTINCT is on (key, exchangeId, currency), so positions that disagree on
    // exchange/currency for the same symbol can yield >1 row per key — dedupe by
    // key (first wins); the reference copy is descriptive, not load-bearing.
    const byKey = new Map<
      string,
      { exchangeId: string | null; currency: string | null }
    >();
    for (const r of rows) {
      if (!byKey.has(r.key)) {
        byKey.set(r.key, { exchangeId: r.exchangeId, currency: r.currency });
      }
    }
    const data = [...byKey.entries()].map(([canonicalSymbol, v]) => ({
      canonicalSymbol,
      exchangeId: v.exchangeId,
      currency: v.currency,
    }));
    const { count } = await this.prisma.stockAsset.createMany({
      data,
      skipDuplicates: true,
    });
    if (count > 0) {
      this.logger.log(
        `Reconciled ${count} new StockAsset row(s) from positions`,
      );
    }
  }

  /**
   * (Re-)fetch names for a bounded batch, ordered by `nameCheckedAt` NULLS FIRST
   * — never-checked rows first, then least-recently-checked. `fetchAndStoreName`
   * stamps `nameCheckedAt` on every attempt, so this rotates: a symbol Yahoo
   * can't resolve moves to the back and can't starve newer rows, and over
   * successive daily runs the whole table is re-checked (catching renames).
   *
   * @param refreshAll false → only `name IS NULL` (fill — small batch, served by
   *   the partial index). true → ALL rows (daily rename refresh — larger batch;
   *   the `where: {}` query is NOT index-served, but it's an in-memory sort of a
   *   few-thousand-row table once a day, negligible at the scalability target).
   *   Sequential; `fetchAndStoreName` is best-effort and never throws.
   */
  private async processNames(refreshAll: boolean): Promise<void> {
    const rows = await this.prisma.stockAsset.findMany({
      where: refreshAll ? {} : { name: null },
      select: { canonicalSymbol: true },
      orderBy: { nameCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: refreshAll ? REFRESH_BATCH : FILL_BATCH,
    });
    if (rows.length === 0) return;

    let named = 0;
    for (const { canonicalSymbol } of rows) {
      if (await this.stockAsset.fetchAndStoreName(canonicalSymbol)) named += 1;
    }
    this.logger.log(
      `StockAsset name ${refreshAll ? 'refresh' : 'fill'}: ${named}/${rows.length} named (batch)`,
    );
  }

  /**
   * Pull the whole US symbol universe from Finnhub `/stock/symbol?exchange=US`
   * (ONE bulk call on the lowest-priority `bulk` lane) and INSERT any newly-listed
   * symbols into `StockAsset` (`createMany skipDuplicates` — names of existing
   * rows are never touched, so the name-refresh sweep keeps them current and a
   * re-run is idempotent). The ONE non-insert write is the venue
   * reconciliation: dotted rows the enumeration lists get their `exchangeId`
   * (+ currency reference copy) corrected to US, healing a class-share row the
   * search write-through first stored under its suffix-derived venue. Rows are
   * filtered to stock-like `type`s (the shared `STOCK_LIKE_TYPES` whitelist)
   * and mapped to the seeded `US` Exchange; a nameless listing is still
   * ingested (`name = null`, the pending marker, refined later by
   * Yahoo). Best-effort: any failure logs and returns — the daily cadence
   * self-heals, and the on-demand search still fills gaps for a brand-new IPO
   * before the next run.
   *
   * Re-entrancy is guarded by its OWN `isEnumerating` flag (not the sweep's
   * `isProcessing`) so it can run independently of the name-refresh sweep — the
   * two are disjoint and MVCC-safe to interleave.
   */
  async enumerateUsUniverse(): Promise<void> {
    if (this.isEnumerating) {
      this.logger.debug('US enumeration already running — skipping this tick');
      return;
    }
    if (!this.finnhub.isConfigured) {
      this.logger.warn(
        'FINNHUB_API_KEY not configured — skipping US universe enumeration',
      );
      return;
    }
    this.isEnumerating = true;
    try {
      const exchange = await this.prisma.exchange.findUnique({
        where: { exchangeCode: ENUMERATION_EXCHANGE_CODE },
        select: { id: true, currency: true },
      });
      if (!exchange) {
        this.logger.error(
          `Exchange "${ENUMERATION_EXCHANGE_CODE}" is not seeded — cannot enumerate the US universe`,
        );
        return;
      }

      const slot = await this.acquireBulkSlot();
      if (!slot) {
        this.logger.warn(
          'Could not acquire a bulk Finnhub slot for US enumeration — skipping (tomorrow self-heals)',
        );
        return;
      }

      let listings: StockSymbolListing[];
      try {
        listings = await this.finnhub.listSymbols(ENUMERATION_EXCHANGE_CODE);
      } catch (err) {
        this.logger.error(
          `US universe enumeration fetch failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        return;
      } finally {
        slot.release();
      }

      const rows = listings
        .filter((l) => isStockLikeType(l.type))
        .map((l) => ({
          canonicalSymbol: l.symbol,
          // Trim to null (empty → the pending marker), mirroring the
          // search write-through; the Yahoo refresh upgrades it later.
          name: l.description?.trim() || null,
          exchangeId: exchange.id,
          // US listings quote in the exchange currency; StockAsset.currency is a
          // descriptive reference copy (Position.currency stays authoritative).
          currency: exchange.currency,
        }));

      if (rows.length === 0) {
        this.logger.warn(
          'US universe enumeration returned no stock-like symbols',
        );
        return;
      }

      let inserted = 0;
      for (let i = 0; i < rows.length; i += ENUMERATION_INSERT_CHUNK) {
        const { count } = await this.prisma.stockAsset.createMany({
          data: rows.slice(i, i + ENUMERATION_INSERT_CHUNK),
          skipDuplicates: true,
        });
        inserted += count;
      }

      // Venue reconciliation (see symbol-venue.ts): a DOTTED US class share ("MKC.V") whose
      // row was first created by the search write-through carries the wrong
      // suffix-derived venue (TSX Venture) — and insert-only writes would keep
      // it wrong forever, leaving that symbol un-addable (mis-routed to Yahoo
      // → 404 at position creation). The enumeration is the authoritative "is
      // US" source, so it corrects the venue (and the currency reference copy)
      // of any dotted row it lists. Scoped to dotted symbols only: bare
      // symbols always resolved US anyway, and this must never touch rows the
      // enumeration does not list. Names stay untouched (the Yahoo refresh
      // owns them).
      const dottedSymbols = rows
        .filter((r) => r.canonicalSymbol.includes('.'))
        .map((r) => r.canonicalSymbol);
      let venueCorrected = 0;
      for (let i = 0; i < dottedSymbols.length; i += ENUMERATION_INSERT_CHUNK) {
        const { count } = await this.prisma.stockAsset.updateMany({
          where: {
            canonicalSymbol: {
              in: dottedSymbols.slice(i, i + ENUMERATION_INSERT_CHUNK),
            },
            // `not` alone excludes NULL rows (SQL semantics) — a dotted row
            // with no venue at all must be corrected too, hence the OR.
            OR: [{ exchangeId: null }, { exchangeId: { not: exchange.id } }],
          },
          data: { exchangeId: exchange.id, currency: exchange.currency },
        });
        venueCorrected += count;
      }

      this.logger.log(
        `US universe enumeration: ${inserted} new StockAsset row(s) from ${rows.length} stock-like listings` +
          (venueCorrected > 0
            ? `, ${venueCorrected} dotted row(s) venue-corrected to US`
            : ''),
      );
    } catch (err) {
      this.logger.error(
        `US universe enumeration failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isEnumerating = false;
    }
  }

  /**
   * Poll the lowest-priority `bulk` lane for a slot up to a bounded wait. Returns
   * null if no slot frees in time (the enumeration is then skipped — the daily
   * cadence self-heals). Non-blocking `tryConsume` per attempt so the bulk lane's
   * yield-to-everyone semantics hold.
   */
  private async acquireBulkSlot(): Promise<FinnhubSlot | null> {
    const deadline = Date.now() + BULK_SLOT_MAX_WAIT_MS;
    for (;;) {
      const slot = this.rateLimiter.tryConsume('bulk');
      if (slot) return slot;
      if (Date.now() >= deadline) return null;
      await this.sleep(BULK_SLOT_POLL_MS);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
