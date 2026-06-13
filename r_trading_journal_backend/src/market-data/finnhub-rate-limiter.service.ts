import { Injectable, Logger } from '@nestjs/common';

// Finnhub's hard ceiling is 60 calls / 60s; we leave a 2-call buffer.
const MAX_CALLS = 58;
const WINDOW_MS = 60_000;
// Slots held back from the `live` lane *while a background consumer is waiting*,
// so a saturating live workload (the held-ticker price refresh during market
// hours) cannot starve background jobs (import symbol resolution). HALF of the
// budget — owner's choice (decisions doc D-finnhub-priority) — derived from
// MAX_CALLS so the "half" relationship is the single source of truth and the
// two constants can never drift. The reserve is demand-gated: with no background
// waiter, `live` may use the full window.
const BG_RESERVE = Math.floor(MAX_CALLS / 2);

// Bounds on how long a waiting background acquirer sleeps between retries. The
// natural wake time is "when the oldest in-window call expires"; we clamp it so
// a never-freeing window still re-checks the deadline, and a just-freed slot is
// claimed promptly.
const BG_POLL_MIN_MS = 25;
const BG_POLL_MAX_MS = 1_000;

/** Which priority lane a Finnhub call belongs to. */
export type RateLimitLane = 'live' | 'background';

/**
 * Shared, app-wide Finnhub rate limiter with two priority lanes over ONE 58/60s
 * sliding window (the real Finnhub quota is global, so all callers share it).
 *
 * - **`live`** — interactive / latency-sensitive work (on-demand quotes, symbol
 *   info, the user-typed symbol search, the held-ticker price refresh cron).
 *   Non-blocking: `tryConsume('live')` returns false instead of waiting. While a
 *   background consumer is waiting, live is additionally capped at its OWN usage
 *   reaching `MAX − BG_RESERVE`, leaving the reserve free for background.
 * - **`background`** — deferrable bulk work (CSV-import symbol resolution; any
 *   future job). `acquire()` WAITS for a free slot instead of failing, up to a
 *   caller-supplied deadline. It is bounded only by the global `MAX`, so it
 *   bursts to the full window when live is idle and is guaranteed ≥ `BG_RESERVE`
 *   when both lanes contend (because live's own cap frees that many).
 *
 * Per-lane window usage is counted SEPARATELY so the caps above are exact. Under
 * mutual saturation the split settles around `MAX − BG_RESERVE` live /
 * `BG_RESERVE` background. Single-threaded Node makes every check-then-consume
 * atomic; `acquire` is the only async path and re-checks on each wake.
 *
 * NOTE: multiple background acquirers share the lane by independent polling
 * (rough FIFO, not a strict queue). Adequate for the handful of concurrent
 * background consumers at this app's scale; a strict queue is a future change.
 */
@Injectable()
export class FinnhubRateLimiterService {
  private readonly logger = new Logger(FinnhubRateLimiterService.name);
  // Insertion-ordered call timestamps, kept per lane so each lane's own usage is
  // countable. Both are evicted against the same sliding window.
  private readonly liveStamps: number[] = [];
  private readonly backgroundStamps: number[] = [];
  // How many background acquirers are currently waiting. > 0 arms the live
  // reserve (the demand gate).
  private bgWaiters = 0;

  /**
   * Non-blocking token consume. Returns true if a token was taken, false if the
   * lane is at capacity. `live` is the default so existing call sites are
   * unchanged. Both lanes honour the global `MAX`; `live` additionally yields
   * the reserve to a waiting background consumer.
   */
  tryConsume(lane: RateLimitLane = 'live'): boolean {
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

    (lane === 'live' ? this.liveStamps : this.backgroundStamps).push(now);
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
    for (const stamps of [this.liveStamps, this.backgroundStamps]) {
      while (stamps.length > 0 && stamps[0] <= cutoff) stamps.shift();
    }
  }

  private total(): number {
    return this.liveStamps.length + this.backgroundStamps.length;
  }

  /** Sleep until the oldest in-window call expires (a slot frees), clamped and
   * never past the deadline. Assumes the window is full (called only then), so
   * there is always an oldest stamp. */
  private nextPollDelay(now: number, deadline: number): number {
    const oldest = Math.min(
      this.liveStamps[0] ?? Infinity,
      this.backgroundStamps[0] ?? Infinity,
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
