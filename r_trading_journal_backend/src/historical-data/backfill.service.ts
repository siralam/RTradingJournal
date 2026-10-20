import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  BackfillAssetClass,
  BackfillState,
  BackfillStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isExchangeOpen } from '../market-data/market-hours';
import { isoDay } from '../common/nearest-prior-resolver';
import { AssetBackfiller, DAY_MS } from './asset-backfiller.interface';
import { FxBackfiller } from './fx-backfiller';
import { StockBackfiller } from './stock-backfiller';
import { CryptoBackfiller } from './crypto-backfiller';

// Phase 2 = populate only. Off-hours placement / yielding to live refresh is
// Phase 3 (design §5); for now a conservative low-frequency tick (every 6h, on
// a fixed UTC schedule — see `handleScheduledTick`) that processes a bounded
// batch is enough and cannot starve the price refresh.
const FIRST_RUN_DELAY_MS = 30_000; // let the app finish booting first
const KEYS_PER_BATCH = 25;
// Drain cap: a tick keeps claiming KEYS_PER_BATCH-sized rounds until the
// eligible queue is empty, so the settled-key re-claim covers EVERY tracked key in
// one tick (a single bounded batch fell days behind once the tracked-key
// count outgrew it — ~80 keys vs 25/tick with only ~3 stock-eligible ticks
// per day; see `claimBatch`). The cap only guards against a pathological loop;
// per-key claims are once-per-tick by construction (`updatedAt < tickStart`).
const MAX_BATCHES_PER_TICK = 40;
const KEY_CONCURRENCY = 3;
// An IN_PROGRESS row older than this is assumed orphaned by a crash mid-run
// and is reclaimed as if PENDING (durability — design §4). Comfortably longer
// than any single key's backfill.
const STALE_IN_PROGRESS_MS = 60 * 60 * 1000; // 1h

// A key whose newest stored day is older than this — AFTER a tick has just
// tried to advance it — is stuck, and the operator should know.
//
// Calibration matters here, so it is written down. There is no threshold that
// separates "defective" from "healthy" universally, because holidays are not
// modelled: a healthy key can be 3 days behind on a normal Monday and 4 after a
// Monday holiday, while a DEFECTIVE key in an ordinary week is only 4 behind.
// A tight threshold (3–4) would therefore both miss the defect and cry wolf
// every Easter, Christmas, Golden Week and Lunar New Year. So this is a coarse
// BACKSTOP, not a lag detector: 10 days sits above every routine market
// closure, so it stays quiet. Catching a one-day publication lag is the job of
// the per-tick re-claim above (a lag now self-heals within hours); what is left
// for the alarm is the class of failure that is otherwise SILENT FOREVER — a
// delisted symbol, a key the provider permanently rejects, a resolution that
// never yields bars.
const STALE_KEY_WARN_DAYS = 10;
// Cap on the keys NAMED in the warning (the count is always exact). Keeps log
// cardinality bounded when something breaks broadly — an incident should not
// evict the exception traces you need to diagnose it (DEPLOY.md §6c).
const STALE_KEYS_LOGGED = 10;

// Best-effort synchronous warm-up budget for `primeKey` (design §6.6 part 3).
// Default the create path uses to wait for the dispatched provider fetch
// before falling back to async-in-background. Picked to keep the create
// latency budget bounded even when the provider is slow: 3 s is long enough
// for a healthy Finnhub/CoinGecko/Frankfurter round-trip to return the recent
// window, short enough that a degraded provider does not visibly slow down
// the user's "Add position" click. Callers may override (or pass 0 / omit
// to disable warm-up and keep pure 5b behaviour).
export const PRIME_SYNC_TIMEOUT_MS = 3_000;

/** One key a tick tried to advance and left behind. `latestFilled` null = the
 * provider returned nothing for it at all. */
interface StuckKey {
  assetClass: BackfillAssetClass;
  key: string;
  latestFilled: Date | null;
}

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
      // `tick` resets its own latch in a `finally` but deliberately does not
      // swallow a throw from its error LOGGER (see `tick`). Unhandled, that
      // would reach Node's default `--unhandled-rejections=throw` and take the
      // API down over a log line, so both call sites absorb it.
      void this.tick().catch(() => undefined);
    }, FIRST_RUN_DELAY_MS);
  }

  /**
   * Single deterministic backfill schedule: 00:02 / 06:02 / 12:02 / 18:02 UTC.
   *
   * The 00:02 run is the load-bearing one — by UTC 00:00 the prior day's NY
   * close (UTC 21:00 winter / 20:00 summer), HKX close (UTC 08:00), LSE close
   * (UTC 16:30), ECB FX rates (UTC 15:00 publish), and the crypto-daily candle
   * (UTC 00:00, ≤60s CryptoCompare aggregation lag; instant for Binance) are all
   * available upstream, so this tick lands yesterday's daily-aligned closes in
   * `price_history` / `crypto_price_history` / `fx_rate_history` within minutes
   * of midnight. The equity curve's most-recent bucket depends on that daily UTC
   * cutoff (DECISIONS.md ADR-20); a fixed-UTC cron makes the data side of that
   * contract deterministic. The 2-minute offset buffers CryptoCompare's lag.
   *
   * A fixed every-6h cron replaces the earlier boot-relative `@Interval(6h)` +
   * separate `@Cron('2 0 * * *')` pair: it keeps the ~6h refresh cadence but
   * with deterministic, phase-stable wall-clock times (no boot-shift), and the
   * midnight settle is just one of the four runs rather than a bolt-on. The
   * `isProcessing` guard inside `tick()` still makes any overrun idempotent.
   */
  @Cron('2 */6 * * *', { timeZone: 'UTC' })
  async handleScheduledTick() {
    // See `onModuleInit` — the scheduler does not handle a rejected handler
    // either, so a throw here would be an unhandled rejection too.
    await this.tick().catch(() => undefined);
  }

  async tick(): Promise<void> {
    if (this.isProcessing) {
      this.logger.debug('Previous backfill tick still running — skipping');
      return;
    }
    this.isProcessing = true;
    // The OUTER try exists solely for this `finally`. `isProcessing` is a latch
    // with no timeout: if it is ever left true, every future tick short-circuits
    // and the backfill is dead until the process restarts. So the reset must not
    // depend on any inner handler completing — not even on `logger.error` not
    // throwing.
    try {
      // The accumulator is owned HERE, not returned by `processBatch`: a drain
      // that dies on round 5 must still report the stuck keys rounds 1–4 already
      // found. As a return value they would be discarded by the throw — on
      // precisely the tick where knowing is most valuable.
      const stuck: StuckKey[] = [];
      try {
        await this.ensureEnqueued();
        await this.processBatch(stuck);
      } catch (err) {
        this.logger.error(
          `Backfill tick failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Its OWN try, deliberately not sharing the one above: a failed tick is
      // exactly when the store is most likely to be going quietly stale, so the
      // staleness report must still run — and conversely, a broken report must
      // never be mistaken for a broken tick.
      try {
        await this.reportStuckKeys(stuck);
      } catch (err) {
        this.logger.warn(
          `Backfill staleness report failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } finally {
      this.isProcessing = false;
    }
  }

  /**
   * Say out loud that a key is stuck. Without this the store goes stale in
   * silence: the incident this was written for had 86 of 90 tickers frozen for
   * days and nothing in the logs said so — every run reported success, because
   * fetching successfully and receiving nothing new is indistinguishable from a
   * quiet market unless someone compares the watermark against the calendar.
   *
   * Two populations, one line:
   *  - **Still behind after a fetch.** Sourced from the rows this tick already
   *    processed, so it costs no query.
   *
   *    This half is a per-tick sample, NOT a census, and the difference matters
   *    to whoever reads the log. Three populations are outside it: STOCK keys on
   *    a tick where `deferStock` removed them from the claim (so the 18:02 UTC
   *    tick can never name a stale ticker); anything past the round cap or the
   *    no-backfiller bail; and keys whose fetch THREW, which are excluded on
   *    purpose — a throw already logs an error and returns the key to PENDING,
   *    so it is neither silent nor stuck. A key missing from one tick's line is
   *    therefore not evidence of health; the next unfiltered tick will name it.
   *  - **Settled with no data at all** (`latestFilled = null`). These are NEVER
   *    re-claimed (the claim's deliberate omission — a symbol the provider has
   *    nothing for must not burn a call forever), so they can never appear in a
   *    batch. They warn once, weeks ago, then go silent for good — which is the
   *    precise failure this alarm exists to catch. Counting them is not
   *    re-claiming them, so the omission stays intact.
   */
  private async reportStuckKeys(stuck: StuckKey[]): Promise<void> {
    const neverFilled = await this.prisma.backfillState.count({
      where: {
        status: { in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED] },
        latestFilled: null,
      },
    });
    if (stuck.length === 0 && neverFilled === 0) return;

    const parts: string[] = [];
    if (stuck.length > 0) {
      // Oldest first, so the capped list names the worst offenders.
      const sorted = [...stuck].sort(
        (a, b) =>
          (a.latestFilled?.getTime() ?? 0) - (b.latestFilled?.getTime() ?? 0),
      );
      const named = sorted
        .slice(0, STALE_KEYS_LOGGED)
        .map(
          (s) =>
            `${s.assetClass}:${s.key}@${s.latestFilled ? isoDay(s.latestFilled) : 'never'}`,
        )
        .join(' ');
      const more =
        sorted.length > STALE_KEYS_LOGGED
          ? ` (+${sorted.length - STALE_KEYS_LOGGED} more)`
          : '';
      parts.push(
        `${sorted.length} key(s) still >${STALE_KEY_WARN_DAYS}d behind after this tick — ${named}${more}`,
      );
    }
    if (neverFilled > 0) {
      parts.push(
        `${neverFilled} settled key(s) have no provider data at all (never re-claimed by design)`,
      );
    }
    // The threshold qualifies only the first clause — `neverFilled` has no day
    // bound at all (a key that settled an hour ago with no bars counts at once),
    // so it must not sit under a shared `>Nd` header.
    this.logger.warn(`Backfill staleness: ${parts.join('; ')}`);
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
  private async processBatch(stuck: StuckKey[]): Promise<void> {
    // `stuck` is the caller's array (see `tick`): keys this tick tried and left
    // behind. Written by the concurrent workers below; safe because JS runs them
    // on one thread and `push` is the only mutation.
    // Anchored at UTC MIDNIGHT, not `Date.now() - N days`: `latestFilled` is a
    // `@db.Date` (always UTC midnight), so a wall-clock cutoff would make the
    // very same key warn on the 18:02 tick and go quiet on the 00:02 one.
    const now = new Date();
    const staleKeyCutoff = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
        STALE_KEY_WARN_DAYS * DAY_MS,
    );
    // Every row touched during this tick (success OR failure) gets an
    // `updatedAt >= tickStart`, so requiring `updatedAt < tickStart` in the
    // claim makes each key claimable AT MOST ONCE per tick — a hard-failing
    // key cannot retry-loop the drain below. `ensureEnqueued` ran before
    // this, so freshly discovered keys still qualify in round one.
    const tickStart = new Date();

    for (let round = 0; round < MAX_BATCHES_PER_TICK; round++) {
      const claimed = await this.claimBatch(tickStart);
      if (claimed.length === 0) {
        if (round === 0) this.logger.debug('No backfill keys to process');
        return;
      }

      const byClass = new Map<BackfillAssetClass, AssetBackfiller>(
        this.backfillers.map((b) => [b.assetClass, b]),
      );

      let cursor = 0;
      let processed = 0;
      const runNext = async (): Promise<void> => {
        while (cursor < claimed.length) {
          const row = claimed[cursor++];
          const backfiller = byClass.get(row.assetClass);
          if (!backfiller) {
            // Defensive: a class with no registered backfiller. Leave PENDING.
            continue;
          }
          processed += 1;
          await this.processKey(backfiller, row, {
            sink: stuck,
            cutoff: staleKeyCutoff,
          });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(KEY_CONCURRENCY, claimed.length) }, () =>
          runNext(),
        ),
      );

      // A round that processed nothing cannot make progress (every claimed
      // row was the defensive no-backfiller skip, whose `updatedAt` is never
      // bumped) — bail instead of re-claiming the same rows to the cap.
      if (processed === 0) {
        this.logger.warn(
          `Backfill round claimed ${claimed.length} row(s) with no registered backfiller — aborting tick`,
        );
        return;
      }

      // A short round means the eligible queue is drained.
      if (claimed.length < KEYS_PER_BATCH) return;
    }
    this.logger.warn(
      `Backfill tick hit the ${MAX_BATCHES_PER_TICK}-batch cap ` +
        `(${MAX_BATCHES_PER_TICK * KEYS_PER_BATCH} keys) — remaining keys ` +
        'wait for the next tick. If this recurs, the tracked-key count has ' +
        'outgrown the cap.',
    );
  }

  /**
   * Claim one bounded batch of work: PENDING keys, IN_PROGRESS rows orphaned
   * by a crash mid-run (older than STALE_IN_PROGRESS_MS), and the
   * settled-key forward re-claim. Called in a drain loop by `processBatch` —
   * conditions are re-derived per round so a long drain reacts to the market
   * opening mid-tick.
   */
  private async claimBatch(tickStart: Date): Promise<BackfillState[]> {
    const now = new Date();
    const staleCutoff = new Date(now.getTime() - STALE_IN_PROGRESS_MS);

    // Forward daily-append re-claim (UTC). A *settled* key (DONE / EXHAUSTED)
    // is otherwise never re-processed — the claim below only picks up PENDING
    // and orphaned-IN_PROGRESS rows — so its `latestFilled` froze at the day of
    // its first full backfill, and the "00:02 lands yesterday's close" intent
    // was never realised for already-settled keys. `backfillKey` already
    // resumes from `latestFilled − overlap … today`, so no backfiller change is
    // needed.
    //
    // Rejected: a separate daily "mark-stale" cron that resets settled keys to
    // PENDING (a second write path to keep in sync); a `nextRefillAt` column
    // (needs a migration, and `latestFilled` + `updatedAt` already say it); a
    // later stock tick in the same UTC day (23:45 is before 00:02, so the bar
    // is even younger); making the live price refresh write `*_history` (it
    // would store partial-day closes — only ProvisionalCloseService does this,
    // and only after the session has closed).
    //
    // A behind key is re-claimed on EVERY eligible tick, not once per UTC day.
    // The original `updatedAt < startOfTodayUtc` guard meant one attempt per
    // day, and that single attempt lands at ~00:02 — only ~4h after the 20:00
    // UTC US close, which is inside the window where Yahoo has dropped the
    // just-closed session's daily bar for post-session consolidation. Observed
    // 2026-09-05 and 2026-09-09: the 00:0x run fetched successfully, got bars,
    // and simply had no bar newer than the one already stored; the day's only
    // attempt was then spent, so the 06:02 and 12:02 ticks — both stock-eligible
    // and ~10h/~16h after the close — were blocked and the miss cost a full 24h.
    // The outer `updatedAt < tickStart` still makes each key claimable at most
    // once per tick, so this cannot retry-loop inside a single drain.
    //
    // Eligibility is split by the market's own cadence, so a key is not
    // re-fetched on days its market never traded (that would be pure futile
    // provider load, and every futile run still re-emits CLOSE_INGESTED and
    // evicts ~14 days of NAV snapshots):
    //   - STOCK / FX trade on weekdays → compare against the most recent
    //     WEEKDAY. On Sat/Sun/Mon a key holding Friday's close is up to date and
    //     is not claimed at all; a key actually MISSING Friday (latestFilled =
    //     Thursday) still is.
    //   - CRYPTO trades 24/7 → compare against yesterday.
    // Holidays are deliberately not modelled (`market-hours.ts` does not either),
    // so a holiday still costs a few futile re-checks — bounded, and the
    // stale-key alarm below is what makes a persistently stuck key visible.
    const startOfTodayUtc = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const yesterdayUtc = new Date(startOfTodayUtc.getTime() - DAY_MS);
    const lastWeekdayUtc = previousOrSameWeekdayUtc(yesterdayUtc);

    // Off-hours placement (design §5): defer STOCK backfill while the US
    // market (the dominant live-refresh load) is open, so heavy historical
    // pulls do not contend with user-facing price refresh. The exclusion is
    // applied to the *claim query* itself (not an in-loop skip) — otherwise
    // skipped STOCK rows keep the oldest `updatedAt` and would re-fill the
    // bounded batch every tick, starving FX/CRYPTO for the whole session.
    // FX/CRYPTO are never gated (FX has no rate-limited primary; crypto 24/7).
    //
    // Margin note: the US window closes 21:30 UTC and `CLOSE_GRACE_MIN` adds 2h,
    // so STOCK becomes claimable at 23:30 UTC — only 32 minutes before the
    // load-bearing 00:02 tick. Widening that window (or the grace) would
    // silently gate the most important stock tick of the day; the off-hours spec
    // asserts 00:02 stays outside it.
    const deferStock = isExchangeOpen('US', now);

    return this.prisma.backfillState.findMany({
      where: {
        ...(deferStock
          ? { assetClass: { not: BackfillAssetClass.STOCK } }
          : {}),
        // Once per tick (see `processBatch`): rows touched this tick are out.
        updatedAt: { lt: tickStart },
        OR: [
          { status: BackfillStatus.PENDING },
          {
            status: BackfillStatus.IN_PROGRESS,
            updatedAt: { lt: staleCutoff },
          },
          // Settled + behind, weekday markets (STOCK / FX). `lt` against a NULL
          // `latestFilled` is UNKNOWN in SQL, so a key the provider has no data
          // for at all stays dead — the claim's deliberate omission, preserved.
          {
            status: { in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED] },
            assetClass: { not: BackfillAssetClass.CRYPTO },
            latestFilled: { lt: lastWeekdayUtc },
          },
          // Settled + behind, 24/7 market (CRYPTO).
          {
            status: { in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED] },
            assetClass: BackfillAssetClass.CRYPTO,
            latestFilled: { lt: yesterdayUtc },
          },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: KEYS_PER_BATCH,
    });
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

  /**
   * `staleness` is supplied only by the scheduled drain, not by `primeKey`: a
   * key being primed is brand new and *expected* to have no watermark yet, so
   * reporting it as stuck would be noise on the one path where it is normal.
   */
  private async processKey(
    backfiller: AssetBackfiller,
    row: BackfillState,
    staleness?: { sink: StuckKey[]; cutoff: Date },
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
      // The run SUCCEEDED and the key is still behind — the silent failure
      // mode. A thrown run is deliberately not counted here: it already logs an
      // error above and goes back to PENDING, so it is neither silent nor stuck.
      if (
        staleness &&
        (mergedLatest === null || mergedLatest < staleness.cutoff)
      ) {
        staleness.sink.push({ assetClass, key, latestFilled: mergedLatest });
      }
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

/**
 * The most recent Mon–Fri UTC day at or before `day` (Sat/Sun → the preceding
 * Friday). Used by the settled-key re-claim to ask "is this weekday market's
 * newest stored day actually behind?" without re-fetching across a weekend, when
 * no session has happened and the provider has nothing new to give.
 *
 * Deliberately weekday-only, NOT a trading calendar: holidays are not modelled
 * anywhere in this codebase (`market-hours.ts` says so explicitly), so a holiday
 * still costs a few futile re-checks. It also assumes a Sat/Sun weekend, so the
 * Sun–Thu venues `market-hours.ts` marks `FRI_SAT` (Gulf exchanges, Tel Aviv)
 * read as behind on Sat/Sun and get exactly the futile re-checks this exists to
 * avoid — the mirror of the case it fixes. Left as-is on purpose: the claim
 * query has ONE stock bucket, so it cannot branch per venue, and the cost is a
 * few keyless calls. Pure and non-mutating — returns a new Date.
 */
export function previousOrSameWeekdayUtc(day: Date): Date {
  const dow = day.getUTCDay(); // 0 = Sunday, 6 = Saturday
  const backOff = dow === 0 ? 2 : dow === 6 ? 1 : 0;
  return new Date(day.getTime() - backOff * DAY_MS);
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
