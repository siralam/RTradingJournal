import { Test, TestingModule } from '@nestjs/testing';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';

// Mirror the service constants so the intent of each expectation is explicit.
const MAX = 58;
const SEARCH_RESERVE = 3;
const BG_RESERVE = 29; // Math.floor(MAX / 2)
const NON_SEARCH_CAP = MAX - SEARCH_RESERVE; // 55 — live/background ceiling

describe('FinnhubRateLimiterService', () => {
  let service: FinnhubRateLimiterService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FinnhubRateLimiterService],
    }).compile();

    service = module.get<FinnhubRateLimiterService>(FinnhubRateLimiterService);
  });

  // Saturate the whole window: NON_SEARCH_CAP via live + SEARCH_RESERVE via
  // search = MAX total. Used by the acquire() tests that need a genuinely full
  // window (no free slot in ANY lane).
  const fillWindow = () => {
    for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume('live');
    for (let i = 0; i < SEARCH_RESERVE; i++) service.tryConsume('search');
  };

  describe('tryConsume — live/default lane (search reserve held back)', () => {
    it('returns true for the first call', () => {
      expect(service.tryConsume()).toBe(true);
    });

    it('returns true for NON_SEARCH_CAP (55) consecutive live calls', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
        expect(service.tryConsume()).toBe(true);
      }
    });

    it('returns false on the 56th live call — the search reserve is held back', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume();
      expect(service.tryConsume()).toBe(false);
    });

    it('returns false on all subsequent live calls once the live cap is reached', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume();
      expect(service.tryConsume()).toBe(false);
      expect(service.tryConsume()).toBe(false);
      expect(service.tryConsume()).toBe(false);
    });

    it('still lets search consume its reserve after the live lane is saturated', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume('live');
      // The 3 reserved slots remain available exclusively to search.
      for (let i = 0; i < SEARCH_RESERVE; i++) {
        expect(service.tryConsume('search')).toBe(true);
      }
      // Window now genuinely full (55 + 3 = 58).
      expect(service.tryConsume('search')).toBe(false);
    });

    it('returns true again after the 60-second window slides past the oldest entry', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume();
      expect(service.tryConsume()).toBe(false);

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      expect(service.tryConsume()).toBe(true);

      jest.useRealTimers();
    });

    it('evicts only expired entries — partial refill when some entries are still within window', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 30; i++) service.tryConsume();

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // All 30 aged out → live can fill back up to its cap (55).
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false);

      jest.useRealTimers();
    });

    it('sliding window correctly counts only tokens within the last 60 seconds', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 50; i++) service.tryConsume();

      jest.setSystemTime(new Date('2026-01-01T00:00:30.000Z'));

      for (let i = 0; i < 5; i++) {
        expect(service.tryConsume()).toBe(true); // up to the live cap of 55
      }
      expect(service.tryConsume()).toBe(false); // 56th live — reserve held back

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // The 50 calls from t=0 have aged out; the 5 from t=30 are still in window,
      // so live can take 55 − 5 = 50 more before hitting the cap again.
      for (let i = 0; i < NON_SEARCH_CAP - 5; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false); // live cap full again

      jest.useRealTimers();
    });
  });

  describe('search reserve', () => {
    it('guarantees SEARCH_RESERVE slots to search even when live is saturated', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      let searchGranted = 0;
      for (let i = 0; i < MAX; i++) {
        if (service.tryConsume('search')) searchGranted++;
      }
      expect(searchGranted).toBe(SEARCH_RESERVE);
    });

    it('lets search burst to the full window when nothing else is using it', () => {
      for (let i = 0; i < MAX; i++) {
        expect(service.tryConsume('search')).toBe(true);
      }
      expect(service.tryConsume('search')).toBe(false);
      // A fully search-consumed window blocks the other lanes too (global MAX).
      expect(service.tryConsume('live')).toBe(false);
      expect(service.tryConsume('background')).toBe(false);
    });

    it('holds the search reserve back from the background lane as well', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
        expect(service.tryConsume('background')).toBe(true);
      }
      expect(service.tryConsume('background')).toBe(false);
      // …but the reserved slots are still available to search.
      for (let i = 0; i < SEARCH_RESERVE; i++) {
        expect(service.tryConsume('search')).toBe(true);
      }
    });
  });

  describe('priority lanes', () => {
    it('background bursts up to NON_SEARCH_CAP when live is idle', () => {
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
        expect(service.tryConsume('background')).toBe(true);
      }
      expect(service.tryConsume('background')).toBe(false);
      // live also held to the same non-search cap.
      expect(service.tryConsume('live')).toBe(false);
    });

    it('holds only the SEARCH reserve (not the BG reserve) from live while no background consumer waits', () => {
      // No background acquirer is waiting → live may use the full non-search
      // budget (55), but NOT the 3 search-reserved slots.
      for (let i = 0; i < NON_SEARCH_CAP; i++) {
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
      // than the search reserve here, so it dominates).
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

    it('settles the full three-way split under contention: live 29, search 3 (floor), background 26', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // Arm a background waiter behind a full window so the BG reserve is active.
      fillWindow();
      const waiting = service.acquire(5 * 60_000);
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z')); // everything expires

      // Live grabs all it can — capped at MAX − BG_RESERVE while a bg consumer waits.
      let live = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('live')) live++;
      expect(live).toBe(MAX - BG_RESERVE); // 29

      // Background (synchronous primitive) fills the rest of the non-search budget.
      let bg = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('background')) bg++;
      expect(bg).toBe(BG_RESERVE - SEARCH_RESERVE); // 26 — eroded from 29 by the search floor

      // Despite both non-search lanes maxed (nonSearch = 55), search still gets its floor.
      let search = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('search')) search++;
      expect(search).toBe(SEARCH_RESERVE); // 3
      expect(service.tryConsume('search')).toBe(false); // window now genuinely full

      // Drain so the pending acquire resolves (no timer / promise leak).
      await jest.advanceTimersByTimeAsync(61_000);
      await waiting;

      jest.useRealTimers();
    });

    it('background acquire blocked by the search reserve (window NOT full) wakes when a live slot frees', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // 55 live → nonSearch = 55, total = 55 (NOT full: 3 search slots remain).
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume('live');

      // Background is blocked by the search reserve even though the window isn't full.
      const pending = service.acquire(5 * 60_000);
      let settled = false;
      void pending.then(() => (settled = true));

      // A short advance (still inside the window) — background stays blocked.
      await jest.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(false);

      // Once the live stamps age out of the 60s window, a non-search slot frees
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

    it('releases the BG reserve once the last background waiter leaves (live regains the full non-search budget)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume('live');

      // A background acquirer parks with a SHORT deadline and the window never
      // frees, so it times out and disarms the BG reserve.
      const pending = service.acquire(5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBe(false);

      // After the original 60s window slides past, live should once again be able
      // to use the full NON-SEARCH budget (55) — but never the 3 search-reserved
      // slots, which are held back unconditionally.
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));
      let liveGranted = 0;
      for (let i = 0; i < MAX; i++) {
        if (service.tryConsume('live')) liveGranted++;
      }
      expect(liveGranted).toBe(NON_SEARCH_CAP);

      jest.useRealTimers();
    });
  });

  describe('bulk lane — lowest priority (ADR-49 off-hours enumeration)', () => {
    // The non-reserved pool bulk shares with live: MAX − SEARCH_RESERVE − BG_RESERVE.
    const BULK_POOL = MAX - SEARCH_RESERVE - BG_RESERVE; // 26

    it('consumes on an idle window', () => {
      expect(service.tryConsume('bulk')).toBe(true);
    });

    it('caps its burst at the non-reserved pool (26) when live/background are idle — holds BOTH reserves back', () => {
      let granted = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('bulk')) granted++;
      expect(granted).toBe(BULK_POOL);
    });

    it('never starves live: live keeps its BG-reserve floor after bulk maxes the pool', () => {
      for (let i = 0; i < BULK_POOL; i++) {
        expect(service.tryConsume('bulk')).toBe(true);
      }
      // Live still takes the rest of the non-search budget (55 − 26 = 29 = BG_RESERVE).
      let live = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('live')) live++;
      expect(live).toBe(NON_SEARCH_CAP - BULK_POOL);
    });

    it('never starves search: the search floor survives bulk + live saturating the non-search budget', () => {
      for (let i = 0; i < BULK_POOL; i++) service.tryConsume('bulk'); // 26
      for (let i = 0; i < BG_RESERVE; i++) service.tryConsume('live'); // 29 → nonSearch 55
      let search = 0;
      for (let i = 0; i < MAX; i++) if (service.tryConsume('search')) search++;
      expect(search).toBe(SEARCH_RESERVE);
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
      for (let i = 0; i < NON_SEARCH_CAP; i++) service.tryConsume('live');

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
