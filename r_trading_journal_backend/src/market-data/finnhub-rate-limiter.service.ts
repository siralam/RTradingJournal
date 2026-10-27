import { Injectable, Logger } from '@nestjs/common';

// Finnhub's hard ceiling is 60 calls / 60s; we leave a 2-call buffer.
const MAX_CALLS = 58;
const WINDOW_MS = 60_000;
// Slots held back from the `live` lane *while a background consumer is waiting*,
// so a saturating live workload (the held-ticker price refresh during market
// hours) cannot starve background jobs (import symbol resolution). HALF of the
// budget — the owner's choice — derived from
// MAX_CALLS so the "half" relationship is the single source of truth and the
// two constants can never drift. The reserve is demand-gated: with no background
// waiter, `live` may use the full window.
const BG_RESERVE = Math.floor(MAX_CALLS / 2);
// Rejected designs (do not bring them back without a new reason):
//  - one limiter per job: Finnhub's quota is ONE global window, so separate
//    windows would over- or under-use it;
//  - a fixed share for `background`: it must burst to the full window when
//    `live` is idle;
//  - a reserve on a fixed off-hours schedule: market hours differ per exchange
//    and Finnhub also serves non-US prices, so the reserve depends on real
//    demand (a waiting background acquirer), never on an assumed quiet clock.

// Slots held back UNCONDITIONALLY from every non-`interactive` lane, so a call a
// user is waiting for always has room, even when the held-ticker refresh cron or
// CSV-import resolution fills the window. The `interactive` lane is: symbol
// search, the on-demand price lookup (`GET /market/ticker/stock/:ticker`) and the
// new-ticker check of `POST /positions`. Unlike BG_RESERVE this is NOT
// demand-gated: `interactive` is non-blocking (it fails instead of waiting), so by
// the time it asks for a slot it is too late to free one — the reserve must be
// held back at all times. Small (5/58 ≈ 9%); the only cost is the refresh cron
// deferring ≤5 tickers to its next tick.
//
// This reserve protects users from the CRON, not from abuse: one user can still
// use up all 5 slots (stock search has no per-user limit; the quote lookup allows
// 15/min). Raised from 3 after the 2026-10-26 incident: during US market hours
// the cron filled the `live` lane every minute, and adding a new US stock (then
// on `live`) failed with 503 while the reserve sat unused.
const INTERACTIVE_RESERVE = 5;

// Bounds on how long a waiting background acquirer sleeps between retries. The
// natural wake time is "when the oldest in-window call expires"; we clamp it so
// a never-freeing window still re-checks the deadline, and a just-freed slot is
// claimed promptly.
const BG_POLL_MIN_MS = 25;
const BG_POLL_MAX_MS = 1_000;

/** Which priority lane a Finnhub call belongs to. */
export type RateLimitLane = 'live' | 'background' | 'interactive' | 'bulk';

/**
 * Shared, app-wide Finnhub rate limiter with four priority lanes over ONE 58/60s
 * sliding window (the real Finnhub quota is global, so all callers share it).
 *
 * - **`interactive`** — calls a user is waiting for: symbol search, the
 *   on-demand price lookup, and the new-ticker check of `POST /positions`.
 *   Non-blocking, but PROTECTED: `INTERACTIVE_RESERVE` slots are held back
 *   from every other lane at all times, so a saturating refresh cron / import can never fully starve it.
 *   When the window is otherwise idle `interactive` may still burst to the full
 *   `MAX`. It does NOT give way to a waiting background job (only `live` does);
 *   the reserve only guarantees its FLOOR.
 * - **`live`** — the held-ticker price refresh cron, the dashboard's missing-price
 *   self-heal, symbol info, and the import commit's price prime. Non-blocking:
 *   `tryConsume('live')` returns false instead of waiting. Capped at
 *   `MAX − INTERACTIVE_RESERVE` (the interactive floor is held back); and, while a
 *   background consumer is waiting, additionally capped at its OWN usage reaching
 *   `MAX − BG_RESERVE`, leaving the reserve free for background.
 * - **`background`** — deferrable bulk work (CSV-import symbol resolution; any
 *   future job). `acquire()` WAITS for a free slot instead of failing, up to a
 *   caller-supplied deadline. Also held to `MAX − INTERACTIVE_RESERVE` (it must not
 *   eat the interactive floor); within that it bursts when live is idle.
 * - **`bulk`** — the LOWEST-priority lane: the daily off-hours US symbol-universe
 *   enumeration. Non-blocking, and it yields to EVERY other lane — it may
 *   consume only genuinely idle capacity beyond BOTH reserves (the non-reserved
 *   pool it SHARES with `live`, `MAX − INTERACTIVE_RESERVE − BG_RESERVE` = 24, must
 *   have room — so bulk's own ceiling is 24 minus whatever live/background are
 *   already using) AND never while a background consumer is waiting. So it can
 *   never delay a live quote, an import resolution, or an interactive call. It
 *   runs on a quiet off-hours window (US closed) and is ~1 call per day, so the
 *   cap is a guarantee, not a routine constraint. Accepted: a bulk slot used just
 *   before an import waiter arrives stays in the window for up to 60s and can
 *   lower background's floor by 1 (a sliding window cannot evict early). Revisit
 *   only if `bulk` ever makes more than one call.
 *
 * Per-lane window usage is counted SEPARATELY so the caps above are exact. Under
 * full THREE-way contention (live/interactive/background) the split settles at:
 * live = `MAX − BG_RESERVE` (29), interactive = `INTERACTIVE_RESERVE` (5),
 * background = the remainder of the non-interactive budget =
 * `(MAX − INTERACTIVE_RESERVE) − (MAX − BG_RESERVE)` = `BG_RESERVE −
 * INTERACTIVE_RESERVE` (24). NOTE: the interactive reserve therefore lowers
 * background's old worst-case floor from `BG_RESERVE` (29) to 24 — an accepted
 * trade (5 slots off the top for calls a user waits on; import still gets 24/min).
 * `bulk` sits UNDER all of that: it draws only from the non-reserved 24-slot pool
 * it shares with `live`, and only when no background job waits. Single-threaded
 * Node makes every check-then-consume atomic; `acquire` is the only async path and
 * re-checks on each wake.
 *
 * NOTE: multiple background acquirers share the lane by independent polling
 * (rough FIFO, not a strict queue). Adequate for the handful of concurrent
 * background consumers at this app's scale; a strict queue is a future change.
 */
@Injectable()
export class FinnhubRateLimiterService {
  private readonly logger = new Logger(FinnhubRateLimiterService.name);
  // Insertion-ordered call timestamps, kept per lane so each lane's own usage is
  // countable. All are evicted against the same sliding window.
  private readonly liveStamps: number[] = [];
  private readonly backgroundStamps: number[] = [];
  private readonly interactiveStamps: number[] = [];
  private readonly bulkStamps: number[] = [];
  // How many background acquirers are currently waiting. > 0 arms the live
  // reserve (the demand gate).
  private bgWaiters = 0;

  /**
   * Non-blocking token consume. Returns true if a token was taken, false if the
   * lane is at capacity. The lane has no default: every caller must say whether
   * a user is waiting for it (`interactive`) or not. All lanes honour the global
   * `MAX`; every non-`interactive` lane holds back the `INTERACTIVE_RESERVE`
   * floor; `live` additionally yields the `BG_RESERVE` to a waiting background
   * consumer; and `bulk` (lowest priority) yields BOTH reserves and stands down
   * entirely while a background consumer waits.
   */
  tryConsume(lane: RateLimitLane): boolean {
    const now = Date.now();
    this.evict(now);

    if (this.total() >= MAX_CALLS) {
      // A full window is a routine backpressure condition, not an anomaly — and
      // every caller already logs its own contextual line (which ticker/search
      // it rejected, or the cron deferral). Keep this at debug so saturation +
      // the background poll loop don't flood WARN.
      if (lane === 'live') {
        this.logger.debug(
          `Finnhub rate limit at capacity (${MAX_CALLS} calls in last 60s)`,
        );
      }
      return false;
    }

    if (
      lane !== 'interactive' &&
      this.nonInteractive() >= MAX_CALLS - INTERACTIVE_RESERVE
    ) {
      // Window not full, but the interactive floor is held back from every other
      // lane (unconditionally — interactive can't wait, so it can't reclaim later).
      if (lane === 'live') {
        this.logger.debug(
          `Live lane holding the interactive reserve (${INTERACTIVE_RESERVE} slots) back for user-facing calls`,
        );
      }
      return false;
    }

    if (
      lane === 'live' &&
      this.bgWaiters > 0 &&
      this.liveStamps.length >= MAX_CALLS - BG_RESERVE
    ) {
      // Window not full, but the reserve is held for a waiting background job.
      this.logger.debug(
        `Live lane yielding reserve (${BG_RESERVE} slots) to a waiting background consumer`,
      );
      return false;
    }

    if (
      lane === 'bulk' &&
      (this.bgWaiters > 0 ||
        this.nonInteractive() >= MAX_CALLS - INTERACTIVE_RESERVE - BG_RESERVE)
    ) {
      // The lowest-priority lane may take ONLY the non-reserved capacity beyond
      // both the interactive floor and the background reserve, and never while a
      // background consumer is waiting — so the daily off-hours enumeration can
      // never delay a live quote, an import resolution, or an interactive call.
      // `nonInteractive()` counts `bulk` too, so this self-caps a bursting bulk job at
      // the 24-slot non-reserved pool it shares with `live`.
      return false;
    }

    const stamps =
      lane === 'interactive'
        ? this.interactiveStamps
        : lane === 'live'
          ? this.liveStamps
          : lane === 'bulk'
            ? this.bulkStamps
            : this.backgroundStamps;
    stamps.push(now);
    return true;
  }

  /**
   * Background acquire: wait for a free slot, then consume it. Resolves true once
   * a token is taken, or false if `deadlineMs` elapses first (the caller decides
   * what a timeout means — for import that is a RETRYABLE failure, never a
   * fabricated "invalid symbol"). While waiting, the live reserve is armed.
   */
  async acquire(deadlineMs: number): Promise<boolean> {
    const deadline = Date.now() + Math.max(0, deadlineMs);
    this.bgWaiters += 1;
    try {
      for (;;) {
        if (this.tryConsume('background')) return true;
        const now = Date.now();
        if (now >= deadline) return false;
        await this.sleep(this.nextPollDelay(now, deadline));
      }
    } finally {
      this.bgWaiters -= 1;
    }
  }

  /** Drop call timestamps that have aged out of the sliding window. */
  private evict(now: number): void {
    const cutoff = now - WINDOW_MS;
    for (const stamps of [
      this.liveStamps,
      this.backgroundStamps,
      this.interactiveStamps,
      this.bulkStamps,
    ]) {
      while (stamps.length > 0 && stamps[0] <= cutoff) stamps.shift();
    }
  }

  private total(): number {
    return (
      this.liveStamps.length +
      this.backgroundStamps.length +
      this.interactiveStamps.length +
      this.bulkStamps.length
    );
  }

  /** In-window usage of every non-`interactive` lane — what the interactive floor caps
   * (includes `bulk` so the lowest-priority lane can never erode the floor). */
  private nonInteractive(): number {
    return (
      this.liveStamps.length +
      this.backgroundStamps.length +
      this.bulkStamps.length
    );
  }

  /** Sleep until the oldest in-window call expires (a slot frees), clamped and
   * never past the deadline. Reached whenever a background `acquire` is blocked —
   * EITHER the window is full OR the interactive reserve is holding the last slots back
   * from the background lane (so `total()` can be `< MAX` here). In both cases the
   * oldest stamp is the right wake event; the `?? Infinity` guard defends the
   * (unreachable-in-practice) empty-window case rather than assuming one exists. */
  private nextPollDelay(now: number, deadline: number): number {
    const oldest = Math.min(
      this.liveStamps[0] ?? Infinity,
      this.backgroundStamps[0] ?? Infinity,
      this.interactiveStamps[0] ?? Infinity,
      this.bulkStamps[0] ?? Infinity,
    );
    const untilFree = Number.isFinite(oldest)
      ? oldest + WINDOW_MS - now
      : BG_POLL_MAX_MS;
    const clamped = Math.min(
      Math.max(untilFree, BG_POLL_MIN_MS),
      BG_POLL_MAX_MS,
    );
    return Math.min(clamped, Math.max(0, deadline - now));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
