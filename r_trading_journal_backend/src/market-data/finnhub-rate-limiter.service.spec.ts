import { Test, TestingModule } from '@nestjs/testing';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';

describe('FinnhubRateLimiterService', () => {
  let service: FinnhubRateLimiterService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [FinnhubRateLimiterService],
    }).compile();

    service = module.get<FinnhubRateLimiterService>(FinnhubRateLimiterService);
  });

  describe('tryConsume (single live lane — back-compat)', () => {
    it('returns true for the first call', () => {
      expect(service.tryConsume()).toBe(true);
    });

    it('returns true for 58 consecutive calls (full capacity)', () => {
      for (let i = 0; i < 58; i++) {
        expect(service.tryConsume()).toBe(true);
      }
    });

    it('returns false on the 59th call within the same window', () => {
      for (let i = 0; i < 58; i++) {
        service.tryConsume();
      }
      expect(service.tryConsume()).toBe(false);
    });

    it('returns false on all subsequent calls once capacity is reached', () => {
      for (let i = 0; i < 58; i++) {
        service.tryConsume();
      }
      expect(service.tryConsume()).toBe(false);
      expect(service.tryConsume()).toBe(false);
      expect(service.tryConsume()).toBe(false);
    });

    it('returns true again after the 60-second window slides past the oldest entry', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 58; i++) {
        service.tryConsume();
      }
      expect(service.tryConsume()).toBe(false);

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      expect(service.tryConsume()).toBe(true);

      jest.useRealTimers();
    });

    it('evicts only expired entries — partial refill when some entries are still within window', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 30; i++) {
        service.tryConsume();
      }

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      for (let i = 0; i < 28; i++) {
        expect(service.tryConsume()).toBe(true);
      }

      expect(service.tryConsume()).toBe(true); // 29th
      expect(service.tryConsume()).toBe(true); // 30th

      jest.useRealTimers();
    });

    it('sliding window correctly counts only tokens within the last 60 seconds', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      for (let i = 0; i < 50; i++) {
        service.tryConsume();
      }

      jest.setSystemTime(new Date('2026-01-01T00:00:30.000Z'));

      for (let i = 0; i < 8; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false); // 59th — limit hit

      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      for (let i = 0; i < 50; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false); // window full again

      jest.useRealTimers();
    });
  });

  describe('priority lanes', () => {
    it('background bursts to the full window when live is idle', () => {
      for (let i = 0; i < 58; i++) {
        expect(service.tryConsume('background')).toBe(true);
      }
      expect(service.tryConsume('background')).toBe(false);
      // live also blocked — the global MAX is shared.
      expect(service.tryConsume('live')).toBe(false);
    });

    it('does NOT hold back the reserve from live while no background consumer waits', () => {
      // No background acquirer is waiting → live may use the full 58.
      for (let i = 0; i < 58; i++) {
        expect(service.tryConsume('live')).toBe(true);
      }
      expect(service.tryConsume('live')).toBe(false);
    });

    it('caps live at MAX − BG_RESERVE (own usage) while a background consumer waits', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // A background acquirer waits behind a full window so the reserve is armed.
      for (let i = 0; i < 58; i++) service.tryConsume('background');
      const waiting = service.acquire(5 * 60_000); // long deadline; stays pending

      // Free 40 slots so there is plenty of headroom under the global MAX...
      jest.setSystemTime(new Date('2026-01-01T00:01:00.500Z')); // > 60s: all 58 expired
      // ...but live can only take MAX − BG_RESERVE = 29 of them; the rest are
      // reserved for the waiting background consumer.
      let liveGranted = 0;
      for (let i = 0; i < 58; i++) {
        if (service.tryConsume('live')) liveGranted++;
      }
      expect(liveGranted).toBe(58 - 29);

      // Let the pending background acquire resolve so no timer leaks.
      jest.runOnlyPendingTimers();
      await waiting;

      jest.useRealTimers();
    });

    it('acquire resolves true immediately when a slot is free', async () => {
      await expect(service.acquire(1_000)).resolves.toBe(true);
    });

    it('acquire resolves false when the deadline elapses with the window full', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < 58; i++) service.tryConsume('live');

      const pending = service.acquire(10_000);
      // Drive the poll loop forward past the deadline without ever freeing a slot.
      await jest.advanceTimersByTimeAsync(11_000);
      await expect(pending).resolves.toBe(false);

      jest.useRealTimers();
    });

    it('acquire waits, then succeeds once the window frees a slot', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < 58; i++) service.tryConsume('live');

      const pending = service.acquire(5 * 60_000);
      // Slots free after the 60s window slides past the live calls.
      await jest.advanceTimersByTimeAsync(61_000);
      await expect(pending).resolves.toBe(true);

      jest.useRealTimers();
    });

    it('shares the lane across multiple concurrent background acquirers (both succeed)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < 58; i++) service.tryConsume('live');

      // Two background consumers park behind the full window simultaneously.
      const first = service.acquire(5 * 60_000);
      const second = service.acquire(5 * 60_000);

      // Once the live calls age out, both freed slots are claimed — neither
      // waiter is starved by the other.
      await jest.advanceTimersByTimeAsync(61_000);
      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);

      jest.useRealTimers();
    });

    it('releases the reserve once the last background waiter leaves (live regains the full window)', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
      for (let i = 0; i < 58; i++) service.tryConsume('live');

      // A background acquirer parks with a SHORT deadline and the window never
      // frees, so it times out and disarms the reserve.
      const pending = service.acquire(5_000);
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(pending).resolves.toBe(false);

      // After the original 60s window slides past, live should once again be
      // able to use the FULL 58 (no reserve held — no waiter remains).
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));
      let liveGranted = 0;
      for (let i = 0; i < 58; i++) {
        if (service.tryConsume('live')) liveGranted++;
      }
      expect(liveGranted).toBe(58);

      jest.useRealTimers();
    });
  });
});
