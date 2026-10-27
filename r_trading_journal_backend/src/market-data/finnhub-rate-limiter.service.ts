import { Injectable, Logger } from '@nestjs/common';
import { FINNHUB_LONGEST_CALL_MS } from './providers/finnhub.provider';

// Finnhub's hard ceiling is 60 calls / 60s; we leave a 2-call buffer.
const MAX_CALLS = 58;
const WINDOW_MS = 60_000;

// When does a call stop counting? 60 s after its ANSWER came back, not 60 s
// after we sent it. Finnhub starts its own count when the call ARRIVES, which
// is a little after we send it and always before the answer comes back. So
// counting from the answer can never free a slot before Finnhub does, however
// slow the network is — without a guessed safety gap. This matters because the
// refresh job and `acquire` take a slot the moment one frees.
//
// A caller reports the answer with `slot.release()`. If it never does (a bug),
// the call still stops counting once its timeout must have ended it:
// `sentAt + FINNHUB_LONGEST_CALL_MS`, then the 60 s window. This backstop is
// only safe if the call is SENT right after the slot is taken, so callers take
// the slot last, just before the request.
/** How long a slot taken now keeps counting when its caller releases it as
 * soon as the call ends (at most the call's timeout, then 60 s). A caller that
 * does slow work before `release()` makes its call count longer. */
export const SLOT_FREES_WITHIN_MS = FINNHUB_LONGEST_CALL_MS + WINDOW_MS;

// Slots held back UNCONDITIONALLY from every non-`interactive` lane, so a call a
// user is waiting for always has room, even when the held-ticker refresh cron or
// an import fills the window. The `interactive` lane is: symbol search, the
// on-demand price lookup (`GET /market/ticker/stock/:ticker`) and the new-ticker
// check of `POST /positions`. It is held back at all times because
// `interactive` never waits (it fails instead), so by the time it asks for a
// slot it is too late to free one. Small (5/58 ≈ 9%); the only cost is the
// refresh cron waiting a little longer for ≤5 tickers in a busy minute.
//
// This reserve protects users from the CRON, not from abuse: one user can still
// use up all 5 slots (stock search has no per-user limit; the quote lookup allows
// 15/min). Raised from 3 after the 2026-10-26 incident: during US market hours
// the cron filled the `live` lane every minute, and adding a new US stock (then
// on `live`) failed with 503 while the reserve sat unused.
const INTERACTIVE_RESERVE = 5;

// The share kept for regular work (`live`: the refresh cron; and `bulk`):
// half the budget, the owner's choice. Derived from MAX_CALLS so the "half"
// can never drift.
const REGULAR_SHARE = Math.floor(MAX_CALLS / 2); // 29

// The most `priority` may hold at once: what is left after the user reserve and
// the regular share (58 − 5 − 29 = 24). A HARD cap, even when nothing else runs:
// priority work (fetching a missing symbol or price) must never be able to stop
// the regular refresh, even when one stock keeps failing and is retried.
const PRIORITY_CAP = MAX_CALLS - INTERACTIVE_RESERVE - REGULAR_SHARE;

// Bounds on how long a waiting acquirer sleeps between retries. The natural
// wake time is "when the first in-window call leaves the window"; we clamp it so
// a call still waiting for its answer (its end time is not known yet) is
// re-checked every second, a never-freeing window still re-checks the deadline,
// and a just-freed slot is claimed promptly.
const POLL_MIN_MS = 25;
const POLL_MAX_MS = 1_000;

/** Which lane a Finnhub call belongs to. */
export type RateLimitLane = 'live' | 'priority' | 'interactive' | 'bulk';

/** The lanes whose callers may wait for a slot with `acquire`. */
export type WaitingLane = Extract<RateLimitLane, 'live' | 'priority'>;

/**
 * One taken slot. Call `release()` once the Finnhub call is over (answer,
 * error or timeout), normally in a `finally`. Calling it again does nothing.
 *
 * `cancel()` is ONLY for a call that was never sent (for example, the price
 * arrived while the caller waited for the slot). It gives the slot back at
 * once. Never cancel after sending: Finnhub has counted that call.
 */
export interface FinnhubSlot {
  release(): void;
  cancel(): void;
}

/** One call in the window. `doneAt` is null until the caller releases it.
 * `waited`: the slot came from `acquire` (a caller waiting in line). */
interface CallStamp {
  sentAt: number;
  doneAt: number | null;
  waited: boolean;
}

/**
 * Shared, app-wide Finnhub rate limiter: four lanes over ONE 58/60s window
 * (the real Finnhub quota is global, so all callers share it).
 *
 * ```
 *  58 slots
 *  ┌─────────────┬───────────────────────┬─────────────────────────────┐
 *  │ interactive │ priority (cap 24)     │ regular: live + bulk (29)   │
 *  │ 5, always   │ never more than this, │ may borrow idle priority    │
 *  │ held back   │ never takes regular   │ slots while nobody waits    │
 *  └─────────────┴───────────────────────┴─────────────────────────────┘
 * ```
 *
 * - **`interactive`** — calls a user is waiting for: symbol search, the
 *   on-demand price lookup, and the new-ticker check of `POST /positions`.
 *   Never waits. `INTERACTIVE_RESERVE` slots are held back from every other
 *   lane at all times. When the window is otherwise idle it may still burst to
 *   the full `MAX` (into the others' room); the reserve only guarantees its floor.
 * - **`priority`** — fetching a symbol or price we do not have yet: CSV-import
 *   symbol resolution and the import commit's price prime (both WAIT with
 *   `acquire('priority', …)`), and the dashboard's missing-price self-heal
 *   (`tryConsume`, never waits). Capped at `PRIORITY_CAP` (24) at all times.
 *   A caller that does not wait gives way to callers that wait: while anyone
 *   waits for a priority slot, `tryConsume('priority')` returns null, so the
 *   dashboard self-heal can never jump ahead of an import.
 * - **`live`** — the regular work: the held-ticker refresh cron (which WAITS
 *   with `acquire('live', …)`, so a full window does not cost it a whole
 *   minute) and symbol info (`tryConsume`). It may use everything but the
 *   interactive reserve (53) — borrowing idle priority slots — but while
 *   priority work waits in line (a priority caller is waiting, or made a call
 *   after waiting in the last minute: see `priorityInLine`) it takes no new
 *   slot beyond `REGULAR_SHARE` (29, counted with `bulk`). A slot it
 *   already borrowed cannot be taken back (Finnhub has counted it), so a
 *   priority waiter may wait until that slot leaves the window (≤ `SLOT_FREES_WITHIN_MS`). Accepted: without borrowing,
 *   85 US tickers would need 3 runs a round instead of 2. Its floor is 29
 *   minus any interactive burst into its room.
 * - **`bulk`** — the LOWEST lane: the daily off-hours US symbol-list call.
 *   Never waits. It may use only idle regular room (`live + bulk < 29`, which
 *   also keeps priority's 24 free) and stands down while anyone waits in any
 *   lane, so it can never delay any other call. ~1 call per day.
 *
 * Under full contention the split settles at interactive 5, priority 24,
 * regular 29. Single-threaded Node makes every check-then-take atomic;
 * `acquire` is the only async path and re-checks on each wake.
 *
 * Rejected designs (do not bring them back without a new reason):
 *  - one limiter per job: Finnhub's quota is ONE global window, so separate
 *    windows would over- or under-use it;
 *  - a priority pool with no cap (until 2026-10-27: "29 slots kept for an
 *    import while it waits", which could burst to 53): fetches for a stock that
 *    keeps failing could then fill the window and stop the regular refresh;
 *  - a reserve on a fixed off-hours schedule: market hours differ per exchange
 *    and Finnhub also serves non-US prices, so the rules depend on real
 *    demand (a waiting caller), never on an assumed quiet clock.
 *
 * NOTE: callers waiting in one lane share it by independent polling (rough
 * first-come order, not a strict queue). Fine for the few waiting callers at
 * this app's scale (an import resolves and primes one symbol at a time).
 */
@Injectable()
export class FinnhubRateLimiterService {
  private readonly logger = new Logger(FinnhubRateLimiterService.name);
  // The calls in the window, kept per lane so each lane's own usage is
  // countable. A call leaves the window at `expiresAt` (see the top of this file).
  private readonly stamps: Record<RateLimitLane, CallStamp[]> = {
    live: [],
    priority: [],
    interactive: [],
    bulk: [],
  };
  // How many callers are waiting in `acquire`, per lane.
  private readonly waiters: Record<WaitingLane, number> = {
    live: 0,
    priority: 0,
  };

  /**
   * Take a slot without waiting. Returns the slot, or null if the lane is full
   * right now. The lane has no default: every caller must say what kind of
   * call it is.
   */
  tryConsume(lane: RateLimitLane): FinnhubSlot | null {
    const now = Date.now();
    this.evict(now);
    // A caller that does not wait gives way to those already waiting in line.
    const blocked =
      lane === 'priority' && this.waiters.priority > 0
        ? 'Priority lane: callers waiting in line go first'
        : this.blockedReason(lane);
    if (blocked !== null) {
      // A full window is routine backpressure, not an anomaly, and every caller
      // logs its own line (which ticker/search it rejected, or the cron
      // deferral). Debug only, and only for `live`, so saturation doesn't flood
      // the logs.
      if (lane === 'live') this.logger.debug(blocked);
      return null;
    }
    return this.take(lane, now);
  }

  /**
   * Wait for a free slot, then take it. Resolves with the slot, or null if
   * `deadlineMs` passes first (the caller decides what that means — for import
   * a RETRYABLE failure, never a made-up "invalid symbol"; for the refresh cron
   * "leave the rest for the next run"). Also null once `signal` is aborted.
   * A `priority` waiter holds the regular lanes to their share while it waits
   * and while its call stays in the window; a `live` waiter only makes `bulk`
   * stand down.
   */
  async acquire(
    lane: WaitingLane,
    deadlineMs: number,
    signal?: AbortSignal,
  ): Promise<FinnhubSlot | null> {
    const deadline = Date.now() + Math.max(0, deadlineMs);
    this.waiters[lane] += 1;
    try {
      for (;;) {
        const now = Date.now();
        this.evict(now);
        // No log on each retry: the waiting caller logs once.
        if (this.blockedReason(lane) === null) {
          return this.take(lane, now, true);
        }
        // `signal`: the caller is shutting down. Sleeps are ≤ 1 s, so it stops soon.
        if (now >= deadline || signal?.aborted) return null;
        await this.sleep(this.nextPollDelay(now, deadline));
      }
    } finally {
      this.waiters[lane] -= 1;
    }
  }

  /** Why `lane` cannot take a slot right now (a debug line), or null if it can. */
  private blockedReason(lane: RateLimitLane): string | null {
    if (this.total() >= MAX_CALLS) {
      return `Finnhub rate limit at capacity (${MAX_CALLS} calls in last 60s)`;
    }
    if (lane === 'interactive') return null;

    if (this.nonInteractive() >= MAX_CALLS - INTERACTIVE_RESERVE) {
      // Window not full, but the interactive floor is held back from every other
      // lane (unconditionally — interactive can't wait, so it can't reclaim later).
      return `Holding the interactive reserve (${INTERACTIVE_RESERVE} slots) back for user-facing calls`;
    }

    if (lane === 'priority' && this.stamps.priority.length >= PRIORITY_CAP) {
      return `Priority lane at its cap (${PRIORITY_CAP} slots)`;
    }

    const regular = this.stamps.live.length + this.stamps.bulk.length;
    if (lane === 'live' && this.priorityInLine() && regular >= REGULAR_SHARE) {
      // Live has used its own share; the rest is for the priority caller.
      return `Live lane at its share (${REGULAR_SHARE} slots) while priority work waits in line`;
    }

    if (
      lane === 'bulk' &&
      (this.waiters.priority > 0 ||
        this.waiters.live > 0 ||
        regular >= REGULAR_SHARE)
    ) {
      return 'Bulk lane yielding to every other lane';
    }

    return null;
  }

  /**
   * Is priority work waiting in line? True while a priority caller waits, AND
   * while a call it made after waiting is still in the window. The second part
   * matters because an import makes its calls one by one: between two calls
   * nobody is waiting, and without it the refresh cron (which also waits, and
   * wakes the moment a slot frees) would take those slots back each time.
   * Then the import's next call would wait up to a minute, again and again.
   */
  private priorityInLine(): boolean {
    return (
      this.waiters.priority > 0 || this.stamps.priority.some((s) => s.waited)
    );
  }

  /** Record a new call in `lane` and hand back its slot. */
  private take(lane: RateLimitLane, now: number, waited = false): FinnhubSlot {
    const stamp: CallStamp = { sentAt: now, doneAt: null, waited };
    const stamps = this.stamps[lane];
    stamps.push(stamp);
    return {
      release: () => {
        if (stamp.doneAt === null) stamp.doneAt = Date.now();
      },
      cancel: () => {
        const at = stamps.indexOf(stamp);
        if (at !== -1) stamps.splice(at, 1);
      },
    };
  }

  /** When a call stops counting (see the top of this file). */
  private expiresAt(stamp: CallStamp): number {
    return (stamp.doneAt ?? stamp.sentAt + FINNHUB_LONGEST_CALL_MS) + WINDOW_MS;
  }

  /** Drop calls that have left the window. Calls end in any order, so this
   * checks every call, not just the oldest. */
  private evict(now: number): void {
    for (const stamps of Object.values(this.stamps)) {
      let kept = 0;
      for (const stamp of stamps) {
        if (this.expiresAt(stamp) > now) stamps[kept++] = stamp;
      }
      stamps.length = kept;
    }
  }

  private total(): number {
    return this.nonInteractive() + this.stamps.interactive.length;
  }

  /** In-window usage of every non-`interactive` lane — what the interactive
   * floor caps. */
  private nonInteractive(): number {
    return (
      this.stamps.live.length +
      this.stamps.priority.length +
      this.stamps.bulk.length
    );
  }

  /** Sleep until the first call in the window leaves it (a slot frees), clamped
   * and never past the deadline. Reached whenever an `acquire` is blocked —
   * the window is full OR a cap or share is holding the last slots back (so
   * `total()` can be `< MAX` here). In both cases the first call to leave is the
   * right wake event; the `Infinity` start guards the (unreachable-in-practice)
   * empty-window case rather than assuming one exists. */
  private nextPollDelay(now: number, deadline: number): number {
    let soonest = Infinity;
    for (const stamps of Object.values(this.stamps)) {
      for (const stamp of stamps) {
        soonest = Math.min(soonest, this.expiresAt(stamp));
      }
    }
    const untilFree = Number.isFinite(soonest) ? soonest - now : POLL_MAX_MS;
    const clamped = Math.min(Math.max(untilFree, POLL_MIN_MS), POLL_MAX_MS);
    return Math.min(clamped, Math.max(0, deadline - now));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
