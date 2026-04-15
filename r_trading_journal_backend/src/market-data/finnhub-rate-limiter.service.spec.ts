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

  describe('tryConsume', () => {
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

      // Fill to capacity at t=0
      for (let i = 0; i < 58; i++) {
        service.tryConsume();
      }
      expect(service.tryConsume()).toBe(false);

      // Advance 61 seconds — all entries from t=0 are now outside the 60s window
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      expect(service.tryConsume()).toBe(true);

      jest.useRealTimers();
    });

    it('evicts only expired entries — partial refill when some entries are still within window', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // Consume 30 tokens at t=0
      for (let i = 0; i < 30; i++) {
        service.tryConsume();
      }

      // Advance 61 seconds — those 30 are now expired
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // Consume 28 more tokens at t=61s (28 < 58, so still have capacity)
      for (let i = 0; i < 28; i++) {
        expect(service.tryConsume()).toBe(true);
      }

      // Now at 28 tokens in window — should still accept more (up to 58)
      expect(service.tryConsume()).toBe(true); // 29th
      expect(service.tryConsume()).toBe(true); // 30th

      jest.useRealTimers();
    });

    it('sliding window correctly counts only tokens within the last 60 seconds', () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });

      // Consume 50 tokens at t=0
      for (let i = 0; i < 50; i++) {
        service.tryConsume();
      }

      // Advance 30 seconds — those 50 tokens are still within the window
      jest.setSystemTime(new Date('2026-01-01T00:00:30.000Z'));

      // Only 8 slots remain (58 - 50)
      for (let i = 0; i < 8; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false); // 59th — limit hit

      // Advance another 31 seconds (total 61s from t=0) — first 50 tokens expire
      jest.setSystemTime(new Date('2026-01-01T00:01:01.000Z'));

      // The 8 tokens from t=30s are still in window, so 50 slots open up
      for (let i = 0; i < 50; i++) {
        expect(service.tryConsume()).toBe(true);
      }
      expect(service.tryConsume()).toBe(false); // window full again

      jest.useRealTimers();
    });
  });
});
