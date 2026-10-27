import { Test, TestingModule } from '@nestjs/testing';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';

// Mirror the service constants so the intent of each expectation is explicit.
const MAX = 58;
const INTERACTIVE_RESERVE = 5;
const BG_RESERVE = 29; // Math.floor(MAX / 2)
const NON_INTERACTIVE_CAP = MAX - INTERACTIVE_RESERVE; // 53 — live/background ceiling

describe('FinnhubRateLimiterService', () => {
  let service: FinnhubRateLimiterService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FinnhubRateLimiterService],
    }).compile();

    service = module.get<FinnhubRateLimiterService>(FinnhubRateLimiterService);
  });

  // Saturate the whole window: NON_INTERACTIVE_CAP via live + INTERACTIVE_RESERVE via
  // interactive = MAX total. Used by the acquire() tests that need a genuinely full
  // window (no free slot in ANY lane).
  const fillWindow = () => {
    for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');
    for (let i = 0; i < INTERACTIVE_RESERVE; i++)
      service.tryConsume('interactive');
  };

  describe('tryConsume — live lane (interactive reserve held back)', () => {
    it('returns true for the first call', () => {
      expect(service.tryConsume('live')).toBe(true);
    });

    it('returns true for NON_INTERACTIVE_CAP (53) consecutive live calls', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
    });

    it('returns false on the 54th live call — the interactive reserve is held back', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');
      expect(service.tryConsume('live')).toBe(false);
    });

    it('returns false on all subsequent live calls once the live cap is reached', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');
      expect(service.tryConsume('live')).toBe(false);
      expect(service.tryConsume('live')).toBe(false);
      expect(service.tryConsume('live')).toBe(false);
    });

    it('still lets interactive consume its reserve after the live lane is saturated', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');
      // The 5 reserved slots remain available exclusively to interactive.
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(service.tryConsume('interactive')).toBe(true);
      }
      // Window now genuinely full (53 + 3 = 58).
      expect(service.tryConsume('interactive')).toBe(false);
    });

    it('returns true again after the 60-second window slides past the oldest entry', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');
      expect(service.tryConsume('live')).toBe(false);

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      expect(service.tryConsume('live')).toBe(true);

      jest.useRealTimers();
    });

    it('evicts only expired entries — partial refill when some entries are still within window', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 30; i++) service.tryConsume('live');

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // All 30 aged out → live can fill back up to its cap (53).
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      expect(service.tryConsume('live')).toBe(false);

      jest.useRealTimers();
    });

    it('sliding window correctly counts only tokens within the last 60 seconds', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < NON_INTERACTIVE_CAP - 5; i++)
        service.tryConsume('live'); // 48

      jest.setSystemTime(new Date('2026-01-01T00:00:30.000Z'));

      for (let i = 0; i < 5; i++) {
        expect(service.tryConsume('live')).toBe(true); // up to the live cap of 53
      }
      expect(service.tryConsume('live')).toBe(false); // 54th live — reserve held back

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // The 48 calls from t=0 have aged out; the 5 from t=30 are still in window,
      // so live can take 53 − 5 = 48 more before hitting the cap again.
      for (let i = 0; i < NON_INTERACTIVE_CAP - 5; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      expect(service.tryConsume('live')).toBe(false); // live cap full again

      jest.useRealTimers();
    });
  });

  describe('interactive reserve', () => {
    it('guarantees INTERACTIVE_RESERVE slots to interactive even when live is saturated', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      let interactiveGranted = 0;
      for (let i = 0; i < MAX; i++) {
        if (service.tryConsume('interactive')) interactiveGranted++;
      }
      expect(interactiveGranted).toBe(INTERACTIVE_RESERVE);
    });

    it('lets interactive burst to the full window when nothing else is using it', () => {
      for (let i = 0; i < MAX; i++) {
        expect(service.tryConsume('interactive')).toBe(true);
      }
      expect(service.tryConsume('interactive')).toBe(false);
      // A fully interactive-consumed window blocks the other lanes too (global MAX).
      expect(service.tryConsume('live')).toBe(false);
      expect(service.tryConsume('background')).toBe(false);
    });

    it('holds the interactive reserve back from the background lane as well', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('background')).toBe(true);
      }
      expect(service.tryConsume('background')).toBe(false);
      // …but the reserved slots are still available to interactive.
      for (let i = 0; i < INTERACTIVE_RESERVE; i++) {
        expect(service.tryConsume('interactive')).toBe(true);
      }
    });
  });

  describe('priority lanes', () => {
    it('background bursts up to NON_INTERACTIVE_CAP when live is idle', () => {
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('background')).toBe(true);
      }
      expect(service.tryConsume('background')).toBe(false);
      // live also held to the same non-interactive cap.
      expect(service.tryConsume('live')).toBe(false);
    });

    it('holds only the INTERACTIVE reserve (not the BG reserve) from live while no background consumer waits', () => {
      // No background acquirer is waiting → live may use the full non-interactive
      // budget (53), but NOT the 5 interactive-reserved slots.
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      expect(service.tryConsume('live')).toBe(false);
    });

    it('caps live at MAX − BG_RESERVE (own usage) while a background consumer waits', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // A background acquirer waits behind a full window so the reserve is armed.
      fillWindow();
      const waiting = service.acquire(5 * 60_000); // long deadline; stays pending

      // Free everything so there is plenty of headroom under the global MAX...
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z')); // > 60s: all expired
      // ...but live can only take MAX − BG_RESERVE = 29 of them; the rest are
      // reserved for the waiting background consumer (the BG reserve is tighter
      // than the interactive reserve here, so it dominates).
      let liveGranted = 0;
      for (let i = 0; i < MAX; i++) {
        if (service.tryConsume('live')) liveGranted++;
      }
      expect(liveGranted).toBe(MAX - BG_RESERVE);

      // Let the pending background acquire resolve so no timer leaks.
      jest.runOnlyPendingTimers();
      await waiting;

      jest.useRealTimers();
    });

    it('settles the full three-way split under contention: live 29, interactive 5 (floor), background 24', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // Arm a background waiter behind a full window so the BG reserve is active.
      fillWindow();
      const waiting = service.acquire(5 * 60_000);
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z')); // everything expires

      // Live grabs all it can — capped at MAX − BG_RESERVE while a bg consumer waits.
      let live = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('live')) live++;
      expect(live).toBe(MAX - BG_RESERVE); // 29

      // Background (synchronous primitive) fills the rest of the non-interactive budget.
      let bg = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('background')) bg++;
      expect(bg).toBe(BG_RESERVE - INTERACTIVE_RESERVE); // 24 — eroded from 29 by the interactive floor

      // Despite both non-interactive lanes maxed (nonInteractive = 53), interactive still gets its floor.
      let interactive = 0;
      for (let i = 0; i < MAX; i++)
        if (service.tryConsume('interactive')) interactive++;
      expect(interactive).toBe(INTERACTIVE_RESERVE); // 5
      expect(service.tryConsume('interactive')).toBe(false); // window now genuinely full

      // Drain so the pending acquire resolves (no timer / promise leak).
      await jest.advanceTimersByTimeAsync(61_000);
      await waiting;

      jest.useRealTimers();
    });

    it('background acquire blocked by the interactive reserve (window NOT full) wakes when a live slot frees', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // 53 live → nonInteractive = 53, total = 53 (NOT full: 5 interactive slots remain).
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');

      // Background is blocked by the interactive reserve even though the window isn't full.
      const pending = service.acquire(5 * 60_000);
      let settled = false;
      void pending.then(() => (settled = true));

      // A short advance (still inside the window) — background stays blocked.
      await jest.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(false);

      // Once the live stamps age out of the 60s window, a non-interactive slot frees
      // and the waiter succeeds.
      await jest.advanceTimersByTimeAsync(60_000);
      await expect(pending).resolves.toBe(true);

      jest.useRealTimers();
    });

    it('acquire resolves true immediately when a slot is free', async () => {
      await expect(service.acquire(1_000)).resolves.toBe(true);
    });

    it('acquire resolves false when the deadline elapses with the window full', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();

      const pending = service.acquire(10_000);
      // Drive the poll loop forward past the deadline without ever freeing a slot.
      await jest.advanceTimersByTimeAsync(11_000);
      await expect(pending).resolves.toBe(false);

      jest.useRealTimers();
    });

    it('acquire waits, then succeeds once the window frees a slot', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();

      const pending = service.acquire(5 * 60_000);
      // Slots free after the 60s window slides past the original calls.
      await jest.advanceTimersByTimeAsync(61_000);
      await expect(pending).resolves.toBe(true);

      jest.useRealTimers();
    });

    it('shares the lane across multiple concurrent background acquirers (both succeed)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      fillWindow();

      // Two background consumers park behind the full window simultaneously.
      const first = service.acquire(5 * 60_000);
      const second = service.acquire(5 * 60_000);

      // Once the original calls age out, both freed slots are claimed — neither
      // waiter is starved by the other.
      await jest.advanceTimersByTimeAsync(61_000);
      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);

      jest.useRealTimers();
    });

    it('releases the BG reserve once the last background waiter leaves (live regains the full non-interactive budget)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');

      // A background acquirer parks with a SHORT deadline and the window never
      // frees, so it times out and disarms the BG reserve.
      const pending = service.acquire(5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBe(false);

      // After the original 60s window slides past, live should once again be able
      // to use the full NON-SEARCH budget (53) — but never the 5 interactive-reserved
      // slots, which are held back unconditionally.
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));
      let liveGranted = 0;
      for (let i = 0; i < MAX; i++) {
        if (service.tryConsume('live')) liveGranted++;
      }
      expect(liveGranted).toBe(NON_INTERACTIVE_CAP);

      jest.useRealTimers();
    });
  });

  describe('bulk lane — lowest priority (off-hours enumeration)', () => {
    // The non-reserved pool bulk shares with live: MAX − INTERACTIVE_RESERVE − BG_RESERVE.
    const BULK_POOL = MAX - INTERACTIVE_RESERVE - BG_RESERVE; // 24

    it('consumes on an idle window', () => {
      expect(service.tryConsume('bulk')).toBe(true);
    });

    it('caps its burst at the non-reserved pool (24) when live/background are idle — holds BOTH reserves back', () => {
      let granted = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('bulk')) granted++;
      expect(granted).toBe(BULK_POOL);
    });

    it('never starves live: live keeps its BG-reserve floor after bulk maxes the pool', () => {
      for (let i = 0; i < BULK_POOL; i++) {
        expect(service.tryConsume('bulk')).toBe(true);
      }
      // Live still takes the rest of the non-interactive budget (53 − 24 = 29 = BG_RESERVE).
      let live = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('live')) live++;
      expect(live).toBe(NON_INTERACTIVE_CAP - BULK_POOL);
    });

    it('never starves interactive: the interactive floor survives bulk + live saturating the non-interactive budget', () => {
      for (let i = 0; i < BULK_POOL; i++) service.tryConsume('bulk'); // 24
      for (let i = 0; i < BG_RESERVE; i++) service.tryConsume('live'); // 29 → nonInteractive 53
      let interactive = 0;
      for (let i = 0; i < MAX; i++)
        if (service.tryConsume('interactive')) interactive++;
      expect(interactive).toBe(INTERACTIVE_RESERVE);
    });

    it('stands down entirely while a background consumer is waiting, even with idle capacity', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // Park a background waiter behind a full window (bgWaiters > 0).
      fillWindow();
      const waiting = service.acquire(5 * 60_000);

      // Free the entire window so there is plenty of idle capacity...
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z'));
      // ...but bulk must refuse every slot while the background job waits.
      let bulk = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('bulk')) bulk++;
      expect(bulk).toBe(0);

      // Let the parked background acquire resolve so no timer leaks.
      jest.runOnlyPendingTimers();
      await waiting;

      jest.useRealTimers();
    });

    it('resumes once the last background waiter leaves', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_INTERACTIVE_CAP; i++) service.tryConsume('live');

      // A background acquirer times out and disarms the reserve.
      const pending = service.acquire(5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBe(false);

      // Window slides past the live stamps; bulk can take the pool again.
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));
      expect(service.tryConsume('bulk')).toBe(true);

      jest.useRealTimers();
    });
  });
});
