import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import {
  BackfillAssetClass,
  BackfillState,
  BackfillStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isStockMarketOpen } from '../market-data/market-hours';
import { AssetBackfiller } from './asset-backfiller.interface';
import { FxBackfiller } from './fx-backfiller';
import { StockBackfiller } from './stock-backfiller';
import { CryptoBackfiller } from './crypto-backfiller';

// Phase 2 = populate only. Off-hours placement / yielding to live refresh is
// Phase 3 (design §5); for now a conservative low-frequency tick that
// processes a bounded batch is enough and cannot starve the price refresh.
const TICK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h
const FIRST_RUN_DELAY_MS = 30_000; // let the app finish booting first
const KEYS_PER_TICK = 25;
const KEY_CONCURRENCY = 3;
// An IN_PROGRESS row older than this is assumed orphaned by a crash mid-run
// and is reclaimed as if PENDING (durability — design §4). Comfortably longer
// than any single key's backfill.
const STALE_IN_PROGRESS_MS = 60 * 60 * 1000; // 1h

// Best-effort synchronous warm-up budget for `primeKey` (design §6.6 part 3).
// Default the create path uses to wait for the dispatched provider fetch
// before falling back to async-in-background. Picked to keep the create
// latency budget bounded even when the provider is slow: 3 s is long enough
// for a healthy Finnhub/CoinGecko/Frankfurter round-trip to return the recent
// window, short enough that a degraded provider does not visibly slow down
// the user's "Add position" click. Callers may override (or pass 0 / omit
// to disable warm-up and keep pure 5b behaviour).
export const PRIME_SYNC_TIMEOUT_MS = 3_000;

@Injectable()
export class BackfillService implements OnModuleInit {
  private readonly logger = new Logger(BackfillService.name);
  private readonly backfillers: AssetBackfiller[];
  private isProcessing = false;

  constructor(
    private readonly prisma: PrismaService,
    fxBackfiller: FxBackfiller,
    stockBackfiller: StockBackfiller,
    cryptoBackfiller: CryptoBackfiller,
  ) {
    this.backfillers = [fxBackfiller, stockBackfiller, cryptoBackfiller];
  }

  onModuleInit() {
    setTimeout(() => {
      void this.tick();
    }, FIRST_RUN_DELAY_MS);
  }

  @Interval(TICK_INTERVAL_MS)
  async handleInterval() {
    await this.tick();
  }

  /**
   * Daily wake-up shortly after UTC midnight. By UTC 00:00 the prior day's
   * NY close (UTC 21:00 in winter / 20:00 in summer), HKX close (UTC 08:00),
   * LSE close (UTC 16:30), ECB FX rates (UTC 15:00 publish), and the
   * crypto-daily candle (UTC 00:00, ≤60s aggregation lag for CryptoCompare;
   * instant for Binance) are all available upstream — so this tick is
   * guaranteed to land yesterday's daily-aligned closes in `price_history` /
   * `crypto_price_history` / `fx_rate_history` within ~minutes of midnight.
   *
   * Without this dedicated wake-up the 6h `@Interval` runs phase-shifted
   * from container boot, leaving an unbounded window where the equity
   * curve's most-recent bucket can fall back to the prior trading day's
   * data even though the upstream close has already happened (see
   * DECISIONS.md ADR-20 — the daily UTC cutoff is the boundary the equity
   * curve depends on; this cron makes the data side of that contract
   * deterministic). The 2-minute offset is the documented buffer for
   * CryptoCompare's aggregation lag.
   *
   * The `isProcessing` guard inside `tick()` makes this idempotent against
   * an overlapping `@Interval` run.
   */
  @Cron('2 0 * * *', { timeZone: 'UTC' })
  async handleDailyMidnightCron() {
    this.logger.log(
      "Daily midnight backfill cron firing — settling yesterday's closes",
    );
    await this.tick();
  }

  async tick(): Promise<void> {
    if (this.isProcessing) {
      this.logger.debug('Previous backfill tick still running — skipping');
      return;
    }
    this.isProcessing = true;
    try {
      await this.ensureEnqueued();
      await this.processBatch();
    } catch (err) {
      this.logger.error(
        `Backfill tick failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.isProcessing = false;
    }
  }

  /** Discover currently-needed keys and enqueue any not yet tracked. */
  private async ensureEnqueued(): Promise<void> {
    for (const backfiller of this.backfillers) {
      let keys: string[];
      try {
        keys = await backfiller.discoverKeys();
      } catch (err) {
        this.logger.warn(
          `discoverKeys failed for ${backfiller.assetClass}: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      if (keys.length === 0) continue;

      const rows: Prisma.BackfillStateCreateManyInput[] = keys.map((key) => ({
        assetClass: backfiller.assetClass,
        key,
        status: BackfillStatus.PENDING,
      }));
      // PK (assetClass, key); skipDuplicates leaves already-tracked keys (and
      // their watermarks / DONE status) untouched — enqueue is idempotent.
      const { count } = await this.prisma.backfillState.createMany({
        data: rows,
        skipDuplicates: true,
      });
      if (count > 0) {
        this.logger.log(
          `Enqueued ${count} new ${backfiller.assetClass} backfill key(s)`,
        );
      }
    }
  }

  /**
   * Claim and process a bounded batch of work: PENDING keys plus IN_PROGRESS
   * rows orphaned by a crash mid-run (older than STALE_IN_PROGRESS_MS).
   *
   * Single-instance assumption: the claim (findMany) and the IN_PROGRESS
   * write are not atomic, so two app instances could double-process a key.
   * The deploy is a single droplet (DEPLOY.md) and same-instance overlap is
   * blocked by `isProcessing`; all fact writes are idempotent upserts, so the
   * worst case is wasted provider calls, never corruption. An atomic
   * `UPDATE ... WHERE status=PENDING RETURNING` claim is the documented
   * upgrade path before any multi-instance scaling (see TODO.md).
   */
  private async processBatch(): Promise<void> {
    const staleCutoff = new Date(Date.now() - STALE_IN_PROGRESS_MS);

    // Off-hours placement (design §5): defer STOCK backfill while the US
    // market (the dominant live-refresh load) is open, so heavy historical
    // pulls do not contend with user-facing price refresh. The exclusion is
    // applied to the *claim query* itself (not an in-loop skip) — otherwise
    // skipped STOCK rows keep the oldest `updatedAt` and would re-fill the
    // bounded batch every tick, starving FX/CRYPTO for the whole session.
    // FX/CRYPTO are never gated (FX has no rate-limited primary; crypto 24/7).
    const deferStock = isStockMarketOpen('USD', new Date());

    const claimed = await this.prisma.backfillState.findMany({
      where: {
        ...(deferStock
          ? { assetClass: { not: BackfillAssetClass.STOCK } }
          : {}),
        OR: [
          { status: BackfillStatus.PENDING },
          {
            status: BackfillStatus.IN_PROGRESS,
            updatedAt: { lt: staleCutoff },
          },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: KEYS_PER_TICK,
    });
    if (claimed.length === 0) {
      this.logger.debug('No backfill keys to process');
      return;
    }

    const byClass = new Map<BackfillAssetClass, AssetBackfiller>(
      this.backfillers.map((b) => [b.assetClass, b]),
    );

    let cursor = 0;
    const runNext = async (): Promise<void> => {
      while (cursor < claimed.length) {
        const row = claimed[cursor++];
        const backfiller = byClass.get(row.assetClass);
        if (!backfiller) {
          // Defensive: a class with no registered backfiller. Leave PENDING.
          continue;
        }
        await this.processKey(backfiller, row);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(KEY_CONCURRENCY, claimed.length) }, () =>
        runNext(),
      ),
    );
  }

  /**
   * Prime backfill for a newly-introduced key (design §6.6 part 1). Called
   * from a domain create path (e.g. `PositionsService.create`) the moment a
   * new ticker/asset is added so its history is fetched within seconds
   * instead of waiting up to one 6-hour tick — and, for STOCK during US
   * market hours, instead of waiting *days* behind the off-hours gate.
   *
   * Two-phase by design (the 5a review note):
   *   1. **Synchronous enqueue.** `backfill_state` row is written PENDING
   *      and awaited; the caller's mutation can safely return knowing that
   *      the next `GET /portfolio/nav/history` call (§6.6 part 2) will see
   *      the key in `pending: [...]`.
   *   2. **Fire-and-forget fetch.** The actual provider call is dispatched
   *      asynchronously via the same `processKey` path the regular tick
   *      uses, with **no off-hours gate** (the gate only exists in the
   *      `processBatch` claim query). Errors are logged but never thrown
   *      back to the caller — the caller's mutation must not fail because
   *      a third-party provider hiccupped.
   *
   * Optional best-effort synchronous warm-up (design §6.6 part 3 / 5c):
   * pass `{ syncTimeoutMs }` to await the dispatched fetch for up to the
   * given budget before returning. If the fetch completes in time the
   * caller's next history read sees a populated curve immediately;
   * otherwise primeKey returns with `warmedSync: false` and the dispatch
   * keeps running in the background (the existing `dispatchPrime`
   * try/catch guards the unhandled-rejection path). Never extends the
   * caller's latency beyond `syncTimeoutMs`. Pass `0` / omit to keep the
   * pure 5b fire-and-forget behaviour.
   *
   * Idempotent: if `(assetClass, key)` already exists in `backfill_state`,
   * the createMany inserts 0 rows and primeKey returns immediately. The
   * existing row's progress (whatever PENDING / IN_PROGRESS / DONE /
   * EXHAUSTED state it's in) is left to the regular tick.
   *
   * Race with the regular tick on a freshly-primed row: both could call
   * `processKey` for the same key, both would set IN_PROGRESS, both would
   * fetch — wasted provider calls but no corruption (the upserts inside
   * each backfiller are idempotent). Same single-instance assumption as
   * `processBatch` (TODO P3 — atomic claim before any multi-instance
   * scaling).
   */
  async primeKey(
    assetClass: BackfillAssetClass,
    key: string,
    options: { syncTimeoutMs?: number } = {},
  ): Promise<{ enqueued: boolean; warmedSync: boolean }> {
    const result = await this.prisma.backfillState.createMany({
      data: [{ assetClass, key, status: BackfillStatus.PENDING }],
      skipDuplicates: true,
    });
    if (result.count === 0) {
      // Already tracked — the regular tick will keep it moving. Do not
      // re-dispatch (would race with the tick + waste a provider call).
      return { enqueued: false, warmedSync: false };
    }

    // `dispatchPrime` swallows its own errors today, so this Promise<void>
    // does not reject. The `.catch(() => {})` is defence-in-depth: if a
    // future refactor of `dispatchPrime` ever lets a throw escape AND the
    // timeout wins the race, the lingering background promise would become
    // an unhandled rejection. The no-op catch removes that regression class
    // permanently without affecting today's behaviour.
    const dispatch = this.dispatchPrime(assetClass, key).catch(() => {});

    // Treat non-finite (NaN / +Infinity) and non-positive budgets as
    // "warm-up disabled" — pure 5b fire-and-forget. `setTimeout(NaN)` in
    // Node coerces to 1 ms and silently skips the warm-up; this explicit
    // guard makes the boundary semantics clear in code.
    const rawTimeout = options.syncTimeoutMs ?? 0;
    const syncTimeoutMs =
      Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 0;
    if (syncTimeoutMs === 0) {
      return { enqueued: true, warmedSync: false };
    }

    // Explicit value-flow race: the winner's resolved tag drives
    // `warmedSync`, so no shared-mutable closure carries the result. The
    // dispatch promise keeps running in the background on a timeout loss
    // (already safe — see `.catch` above + `dispatchPrime` internals).
    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      const winner = await Promise.race([
        dispatch.then(() => 'warmed' as const),
        new Promise<'timeout'>((resolve) => {
          timeoutHandle = setTimeout(() => resolve('timeout'), syncTimeoutMs);
        }),
      ]);
      return { enqueued: true, warmedSync: winner === 'warmed' };
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  private async dispatchPrime(
    assetClass: BackfillAssetClass,
    key: string,
  ): Promise<void> {
    try {
      const backfiller = this.backfillers.find(
        (b) => b.assetClass === assetClass,
      );
      if (!backfiller) {
        this.logger.warn(
          `primeKey: no backfiller registered for ${assetClass}`,
        );
        return;
      }
      const row = await this.prisma.backfillState.findUnique({
        where: { assetClass_key: { assetClass, key } },
      });
      if (!row) return; // race: row deleted between enqueue and dispatch
      await this.processKey(backfiller, row);
    } catch (err) {
      // Fire-and-forget — never let an unhandled rejection escape into the
      // event loop. The row stays as whatever state `processKey`'s own
      // error handler left it in (typically PENDING + lastError).
      this.logger.error(
        `primeKey dispatch ${assetClass}:${key} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async processKey(
    backfiller: AssetBackfiller,
    row: BackfillState,
  ): Promise<void> {
    const { assetClass, key } = row;
    await this.prisma.backfillState.update({
      where: { assetClass_key: { assetClass, key } },
      data: { status: BackfillStatus.IN_PROGRESS, lastError: null },
    });

    try {
      const result = await backfiller.backfillKey(key, {
        earliestFilled: row.earliestFilled,
        latestFilled: row.latestFilled,
      });
      // Merge this run's coverage into the persisted watermark so a resume
      // slice never narrows the recorded range.
      const mergedEarliest = minDate(row.earliestFilled, result.earliestFilled);
      const mergedLatest = maxDate(row.latestFilled, result.latestFilled);
      await this.prisma.backfillState.update({
        where: { assetClass_key: { assetClass, key } },
        data: {
          status: result.exhausted
            ? BackfillStatus.EXHAUSTED
            : BackfillStatus.DONE,
          earliestFilled: mergedEarliest ?? undefined,
          latestFilled: mergedLatest ?? undefined,
          lastError: null,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Backfill ${assetClass}:${key} failed: ${message}`);
      // Back to PENDING so a later tick retries; record the error.
      await this.prisma.backfillState.update({
        where: { assetClass_key: { assetClass, key } },
        data: {
          status: BackfillStatus.PENDING,
          lastError: message.slice(0, 1000),
        },
      });
    }
  }
}

function minDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() <= b.getTime() ? a : b;
}

function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}
