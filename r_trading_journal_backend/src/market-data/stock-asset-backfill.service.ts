import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from './stock-asset.service';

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
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockAsset: StockAssetService,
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
}
