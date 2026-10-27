import { Test, TestingModule } from '@nestjs/testing';
import {
  FinnhubRateLimiterService,
  SLOT_FREES_WITHIN_MS,
} from './finnhub-rate-limiter.service';
import type { RateLimitLane } from './finnhub-rate-limiter.service';
import { FINNHUB_LONGEST_CALL_MS } from './providers/finnhub.provider';

// Mirror the service constants so the intent of each expectation is explicit.
const MAX = 58;
const INTERACTIVE_RESERVE = 5;
const REGULAR_SHARE = 29; // Math.floor(MAX / 2)
const PRIORITY_CAP = MAX - INTERACTIVE_RESERVE - REGULAR_SHARE; // 24
const NON_INTERACTIVE_CAP = MAX - INTERACTIVE_RESERVE; // 53 — ceiling of every non-interactive lane

describe('FinnhubRateLimiterService', () => {
  let service: FinnhubRateLimiterService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FinnhubRateLimiterService],
    }).compile();

    service = module.get<FinnhubRateLimiterService>(FinnhubRateLimiterService);
  });

  // Take a slot and report the call as over at once (an instant answer), so it
  // counts for exactly 60 s from now. True if a slot was taken.
  const use = (lane: RateLimitLane): boolean => {
    const slot = service.tryConsume(lane);
    slot?.release();
    return slot !== null;
  };

  // Saturate the whole window: NON_INTERACTIVE_CAP via live + INTERACTIVE_RESERVE via
  // interactive = MAX total. Used by the acquire() tests that need a genuinely full
  // window (no free slot in ANY lane).
  const fillWindow = () => {
    for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
    for (let i = 0; i < INTERACTIVE_RESERVE; i++) use('interactive');
  };

  describe('tryConsume — live lane (interactive reserve held back)', () => {
    it('returns true for the first call', () => {
      expect(use('live')).toBe(true);
    });

    it('returns true for NON_INTERACTIVE_CAP (53) consecutive live calls', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(use('live')).toBe(true);
      }
    });

    it('returns false on the 54th live call — the interactive reserve is held back', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
      expect(use('live')).toBe(false);
    });

    it('returns false on all subsequent live calls once the live cap is reached', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
      expect(use('live')).toBe(false);
      expect(use('live')).toBe(false);
      expect(use('live')).toBe(false);
    });

    it('still lets interactive consume its reserve after the live lane is saturated', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
      // The 5 reserved slots remain available exclusively to interactive.
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(use('interactive')).toBe(true);
      }
      // Window now genuinely full (53 + 3 = 58).
      expect(use('interactive')).toBe(false);
    });

    it('returns true again after the 60-second window slides past the oldest entry', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
      expect(use('live')).toBe(false);

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      expect(use('live')).toBe(true);

      jest.useRealTimers();
    });

    it('evicts only expired entries — partial refill when some entries are still within window', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 30; i++) use('live');

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // All 30 aged out → live can fill back up to its cap (53).
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(use('live')).toBe(true);
      }
      expect(use('live')).toBe(false);

      jest.useRealTimers();
    });

    it('sliding window correctly counts only tokens within the last 60 seconds', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < NON_INTERACTIVE_CAP - 5; i++) use('live'); // 48

      jest.setSystemTime(new Date('2026-01-01T00:00:30.000Z'));

      for (let i = 0; i < 5; i++) {
        expect(use('live')).toBe(true); // up to the live cap of 53
      }
      expect(use('live')).toBe(false); // 54th live — reserve held back

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // The 48 calls from t=0 have aged out; the 5 from t=30 are still in window,
      // so live can take 53 − 5 = 48 more before hitting the cap again.
      for (let i = 0; i < NON_INTERACTIVE_CAP - 5; i++) {
        expect(use('live')).toBe(true);
      }
      expect(use('live')).toBe(false); // live cap full again

      jest.useRealTimers();
    });
  });

  describe('a call counts until 60 s after its answer came back', () => {
    const T0 = new Date('2026-01-01T00:00:00.000Z').getTime();
    const at = (ms: number) => jest.setSystemTime(new Date(T0 + ms));

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date(T0) });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('frees the slot 60 s after the answer, not 60 s after the call was sent', () => {
      const slots = Array.from({ length: NON_INTERACTIVE_CAP }, () =>
        service.tryConsume('live'),
      );
      at(5_000); // every answer takes 5 s
      for (const slot of slots) slot?.release();

      at(61_000); // 61 s after sending, but only 56 s after the answers
      expect(use('live')).toBe(false);

      at(65_001); // just past 60 s after the answers
      expect(use('live')).toBe(true);
    });

    it('frees a call that never reports back once its timeout must have ended it', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');

      at(FINNHUB_LONGEST_CALL_MS + 60_000 - 1);
      expect(use('live')).toBe(false);

      at(SLOT_FREES_WITHIN_MS);
      expect(use('live')).toBe(true);
    });

    it('keeps counting a call released late, until 60 s after its release', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP - 1; i++) use('live');
      const late = service.tryConsume('live');
      at(SLOT_FREES_WITHIN_MS + 5_000); // released after slow work
      late?.release();

      at(SLOT_FREES_WITHIN_MS + 5_000 + 60_000 - 1);
      let granted = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) granted++;
      expect(granted).toBe(NON_INTERACTIVE_CAP - 1); // `late` still counts
    });

    it('ignores a second release (the end time does not move)', () => {
      const slots = Array.from({ length: NON_INTERACTIVE_CAP }, () =>
        service.tryConsume('live'),
      );
      at(5_000);
      for (const slot of slots) slot?.release();
      at(30_000);
      for (const slot of slots) slot?.release();

      at(65_001);
      expect(use('live')).toBe(true);
    });

    it('lets calls that end in any order each leave the window on time', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP - 2; i++) use('live'); // 51, end at t=0
      const slow = service.tryConsume('live'); // sent t=0, answers at t=20 s
      at(1_000);
      const fast = service.tryConsume('live'); // sent t=1 s, answers at t=2 s
      at(2_000);
      fast?.release();
      at(20_000);
      slow?.release();

      // t=62.5 s: the 51 and `fast` have left; `slow` still counts until t=80 s.
      at(62_500);
      let granted = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) granted++;
      expect(granted).toBe(NON_INTERACTIVE_CAP - 1);
    });
  });

  describe('acquire — live lane (the refresh cron waiting for a slot)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('waits, then hands back a slot once one frees', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();

      const pending = service.acquire('live', SLOT_FREES_WITHIN_MS);
      let settled = false;
      void pending.then(() => (settled = true));
      await jest.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(60_000);
      await expect(pending).resolves.not.toBeNull();
    });

    it('does not hold live to its share while it waits (only a priority waiter does)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const waiting = service.acquire('live', 5 * 60_000);

      // Everything has left the window. A priority waiter would cap live at
      // REGULAR_SHARE (29); a live waiter must not.
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      let liveGranted = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) liveGranted++;
      expect(liveGranted).toBe(NON_INTERACTIVE_CAP);

      await jest.advanceTimersByTimeAsync(61_000);
      await waiting;
    });

    it('gives up at once when the caller aborts', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const stop = new AbortController();

      const pending = service.acquire('live', 5 * 60_000, stop.signal);
      stop.abort();
      await jest.advanceTimersByTimeAsync(1_000);
      await expect(pending).resolves.toBeNull();
    });

    it('still holds the interactive reserve back from a live waiter', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');

      // 5 slots are free, but they are kept for users: the waiter gets nothing.
      const pending = service.acquire('live', 5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBeNull();
      expect(use('interactive')).toBe(true);
    });
  });

  describe('interactive reserve', () => {
    it('guarantees INTERACTIVE_RESERVE slots to interactive even when live is saturated', () => {
      for (let i = 0; i < MAX; i++) use('live');
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(use('interactive')).toBe(true);
      }
      expect(use('interactive')).toBe(false);
    });

    it('lets interactive burst to the full window when nothing else is using it', () => {
      for (let i = 0; i < MAX; i++) expect(use('interactive')).toBe(true);
      expect(use('interactive')).toBe(false);
      expect(use('live')).toBe(false);
      expect(use('priority')).toBe(false);
    });

    it('holds the interactive reserve back when live and priority together fill 53', () => {
      for (let i = 0; i < PRIORITY_CAP; i++) expect(use('priority')).toBe(true);
      for (let i = 0; i < REGULAR_SHARE; i++) expect(use('live')).toBe(true);
      expect(use('live')).toBe(false);
      expect(use('priority')).toBe(false);
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(use('interactive')).toBe(true);
      }
    });
  });

  describe('priority lane', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('is capped at PRIORITY_CAP (24) even when the window is idle', () => {
      for (let i = 0; i < PRIORITY_CAP; i++) expect(use('priority')).toBe(true);
      expect(use('priority')).toBe(false);
      // The rest of the window is still open to the other lanes.
      expect(use('live')).toBe(true);
      expect(use('interactive')).toBe(true);
    });

    it('a waiting priority caller is also held to the cap', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < PRIORITY_CAP; i++) use('priority');

      const pending = service.acquire('priority', 5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBeNull();
    });

    it('lets live borrow idle priority slots while no priority caller waits', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(use('live')).toBe(true);
      }
      expect(use('live')).toBe(false);
    });

    it('holds live to REGULAR_SHARE (29) while a priority caller waits', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const waiting = service.acquire('priority', 5 * 60_000);

      // Everything has left the window, but the waiter has not woken yet.
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      let live = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) live++;
      expect(live).toBe(REGULAR_SHARE);

      await jest.advanceTimersByTimeAsync(1_000);
      await expect(waiting).resolves.not.toBeNull();
    });

    it('keeps live at its share between two calls of an import, until the import call leaves the window', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      // The import's call: it waited in line (here it got a slot at once).
      const slot = await service.acquire('priority', 1_000);
      slot?.release();

      // Nobody waits now, but the import is mid-way: live must not borrow.
      let live = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) live++;
      expect(live).toBe(REGULAR_SHARE);

      // A call that did not wait (the dashboard self-heal) does not count.
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      use('priority');
      live = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) live++;
      expect(live).toBe(NON_INTERACTIVE_CAP - 1);
    });

    it('settles the full split under contention: interactive 5, priority 24, regular 29', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const waiting = service.acquire('priority', 5 * 60_000);
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));

      let live = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) live++;
      // The waiter takes one priority slot when it wakes; count the rest.
      await jest.advanceTimersByTimeAsync(1_000);
      const slot = await waiting;
      expect(slot).not.toBeNull();
      let priority = 1;
      for (let i = 0; i < MAX; i++) if (use('priority')) priority++;
      let interactive = 0;
      for (let i = 0; i < MAX; i++) if (use('interactive')) interactive++;

      expect(live).toBe(REGULAR_SHARE);
      expect(priority).toBe(PRIORITY_CAP);
      expect(interactive).toBe(INTERACTIVE_RESERVE);
    });

    it('a waiter gets the next slot that frees after live borrowed the window', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');

      const pending = service.acquire('priority', 5 * 60_000);
      let settled = false;
      void pending.then(() => (settled = true));
      await jest.advanceTimersByTimeAsync(30_000);
      expect(settled).toBe(false);

      await jest.advanceTimersByTimeAsync(31_000);
      await expect(pending).resolves.not.toBeNull();
    });

    it('a caller that does not wait gives way to one waiting in line', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) use('live');
      const waiting = service.acquire('priority', 5 * 60_000);

      // A slot frees, but the waiter has not woken yet: the non-waiting call
      // must not take it.
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      expect(use('priority')).toBe(false);

      await jest.advanceTimersByTimeAsync(1_000);
      await expect(waiting).resolves.not.toBeNull();
      // Nobody waits any more, so a non-waiting call can take a slot again.
      expect(use('priority')).toBe(true);
    });

    it('stops counting a waiter once its deadline passes or it is aborted', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const stop = new AbortController();
      const timedOut = service.acquire('priority', 2_000);
      const aborted = service.acquire('priority', 5 * 60_000, stop.signal);
      stop.abort();
      await jest.advanceTimersByTimeAsync(3_000);
      await expect(timedOut).resolves.toBeNull();
      await expect(aborted).resolves.toBeNull();

      // No waiter left: live may borrow the whole non-interactive budget again.
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      let live = 0;
      for (let i = 0; i < MAX; i++) if (use('live')) live++;
      expect(live).toBe(NON_INTERACTIVE_CAP);
    });

    it('shares the lane between concurrent waiters (both succeed)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();
      const first = service.acquire('priority', 5 * 60_000);
      const second = service.acquire('priority', 5 * 60_000);
      await jest.advanceTimersByTimeAsync(62_000);
      await expect(first).resolves.not.toBeNull();
      await expect(second).resolves.not.toBeNull();
    });

    it('resolves at once when a slot is free', async () => {
      await expect(service.acquire('priority', 1_000)).resolves.not.toBeNull();
    });
  });

  describe('cancel — a call that was never sent', () => {
    it('gives the slot back at once', () => {
      for (let i = 0; i < PRIORITY_CAP - 1; i++) use('priority');
      const slot = service.tryConsume('priority');
      expect(slot).not.toBeNull();
      expect(use('priority')).toBe(false);

      slot?.cancel();
      expect(use('priority')).toBe(true);
    });

    it('does nothing when called twice', () => {
      const slot = service.tryConsume('priority');
      slot?.cancel();
      slot?.cancel();
      for (let i = 0; i < PRIORITY_CAP; i++) expect(use('priority')).toBe(true);
      expect(use('priority')).toBe(false);
    });
  });

  describe('bulk lane — lowest priority (off-hours enumeration)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('consumes on an idle window', () => {
      expect(use('bulk')).toBe(true);
    });

    it('uses only idle regular room (29), leaving priority and interactive untouched', () => {
      for (let i = 0; i < REGULAR_SHARE; i++) expect(use('bulk')).toBe(true);
      expect(use('bulk')).toBe(false);
      for (let i = 0; i < PRIORITY_CAP; i++) expect(use('priority')).toBe(true);
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(use('interactive')).toBe(true);
      }
    });

    it('counts with live toward the regular share', () => {
      for (let i = 0; i < REGULAR_SHARE - 1; i++) use('live');
      expect(use('bulk')).toBe(true);
      expect(use('bulk')).toBe(false);
    });

    it('is not blocked by priority usage alone', () => {
      for (let i = 0; i < PRIORITY_CAP; i++) use('priority');
      expect(use('bulk')).toBe(true);
    });

    it.each(['priority', 'live'] as const)(
      'stands down while a %s caller waits, even with idle room',
      async (lane) => {
        jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
        fillWindow();
        const waiting = service.acquire(lane, 5 * 60_000);
        jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
        expect(use('bulk')).toBe(false);

        await jest.advanceTimersByTimeAsync(1_000);
        await waiting;
        expect(use('bulk')).toBe(true);
      },
    );
  });
});
