import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from './stock-asset.service';

// Let the app finish booting before the first sweep (mirrors the historical
// BackfillService) — also satisfies the "names appear a few minutes after a
// restart" expectation: the startup sweep reconciles + fills existing rows.
const FIRST_RUN_DELAY_MS = 30_000;
// Names per sweep. A normal user's distinct symbol count fits in one sweep
// (so the startup sweep fills them); larger backlogs drain over the hourly
// cron. Bounded so a sweep can't run unboundedly long.
const NAMES_PER_SWEEP = 50;

/**
 * Background catch-up for `StockAsset` display names, modeled on
 * `historical-data/backfill.service.ts` (startup trigger + cron + single-instance
 * `isProcessing` guard), but simpler: a `name IS NULL` row IS the pending marker
 * — no separate state table.
 *
 * Two steps per sweep:
 *   1. **reconcile** — create `StockAsset` rows (name=null) for live stock-position
 *      symbols that lack one. Covers positions created BEFORE this feature; new
 *      positions already get their row synchronously at create. An indexed
 *      anti-join returns only the missing set (empty in steady state).
 *   2. **fill** — fetch the name from Yahoo for a bounded batch of name=null rows.
 *      A symbol Yahoo can't resolve stays NULL (gap policy) and is retried next
 *      sweep.
 *
 * Unlike the price backfill there is NO market-hours gate — a company name is
 * not market-dependent. Only the "fill pending promptly" intent carries over.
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
    // Startup sweep reconciles (one-time migration of pre-feature positions)
    // AND fills — so names appear within minutes of a restart.
    setTimeout(() => {
      void this.sweep(true);
    }, FIRST_RUN_DELAY_MS);
  }

  // Hourly, offset from the historical backfill's :02 so the two jobs don't
  // start in the same second. Steady state = FILL ONLY: reconcile is startup-
  // only because new positions self-register their StockAsset row synchronously
  // at create, so re-scanning the whole `Position` table hourly is wasted work.
  // (A rare failed synchronous register is healed by the next restart's
  // reconcile — acceptable for a best-effort display name.) The keyless Yahoo
  // source has no rate budget to protect; hourly drains a fresh name backlog.
  @Cron('17 * * * *', { timeZone: 'UTC' })
  async handleScheduledTick() {
    await this.sweep(false);
  }

  /**
   * @param reconcile When true, first create StockAsset rows for live stock-
   * position symbols that lack one (startup migration path). The cron passes
   * false — fill only.
   */
  async sweep(reconcile = true): Promise<void> {
    if (this.isProcessing) {
      this.logger.debug('Previous StockAsset sweep still running — skipping');
      return;
    }
    this.isProcessing = true;
    try {
      if (reconcile) await this.reconcileMissingRows();
      await this.fillMissingNames();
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
   * Fetch + store the name for a bounded batch of rows still missing one.
   * Ordered by `nameCheckedAt` NULLS FIRST so never-attempted rows go first and
   * a symbol Yahoo can't resolve (stamped on each miss) rotates to the back —
   * it can't starve newer pending rows. Sequential — `fetchAndStoreName` is
   * best-effort and never throws, and the batch is bounded. A resolvable symbol
   * leaves the name=null set on success; an unresolvable one stays NULL and is
   * retried after everything else.
   */
  private async fillMissingNames(): Promise<void> {
    const pending = await this.prisma.stockAsset.findMany({
      where: { name: null },
      select: { canonicalSymbol: true },
      orderBy: { nameCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: NAMES_PER_SWEEP,
    });
    if (pending.length === 0) return;

    let filled = 0;
    const missed: string[] = [];
    for (const { canonicalSymbol } of pending) {
      if (await this.stockAsset.fetchAndStoreName(canonicalSymbol)) filled += 1;
      else missed.push(canonicalSymbol);
    }
    // Stamp attempted-but-unresolved rows so they sort AFTER never-checked rows
    // next sweep (NULLS FIRST). Keeps a permanently-dead symbol from monopolising
    // every batch. Successful rows already left the name=null set.
    if (missed.length > 0) {
      await this.prisma.stockAsset.updateMany({
        where: { canonicalSymbol: { in: missed } },
        data: { nameCheckedAt: new Date() },
      });
    }
    this.logger.log(
      `StockAsset name backfill: filled ${filled}/${pending.length} (batch)`,
    );
  }
}
