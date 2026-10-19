import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { FxBackfiller } from './fx-backfiller';
import { PrismaService } from '../prisma/prisma.service';
import { FrankfurterProvider } from './providers/frankfurter.provider';
import { AlphaVantageProvider } from './providers/alpha-vantage.provider';
import { FX_INGESTED_EVENT } from './events';

const mockPrisma = {
  portfolio: { findMany: jest.fn() },
  balance: { findMany: jest.fn() },
  position: { findMany: jest.fn() },
  cashflow: { findMany: jest.fn() },
  fXConversion: { findMany: jest.fn() },
  $executeRaw: jest.fn(),
};

const mockFrankfurter = {
  getSupportedCurrencies: jest.fn(),
  getDailyRates: jest.fn(),
};

const mockAlphaVantage = {
  isConfigured: false,
  getDailyRates: jest.fn(),
};

const mockEvents = { emit: jest.fn() };

const FRESH = { earliestFilled: null, latestFilled: null };

describe('FxBackfiller', () => {
  let service: FxBackfiller;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAlphaVantage.isConfigured = false;
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        FxBackfiller,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: FrankfurterProvider, useValue: mockFrankfurter },
        { provide: AlphaVantageProvider, useValue: mockAlphaVantage },
        { provide: EventEmitter2, useValue: mockEvents },
      ],
    }).compile();
    service = moduleRef.get(FxBackfiller);
  });

  describe('discoverKeys', () => {
    it('returns the full SUPPORTED_CURRENCIES set (preemptive) minus USD', async () => {
      // Preemptive FX coverage (decision 2026-05-22): discoverKeys is no
      // longer demand-driven against the live tables. Every non-USD
      // currency in `SUPPORTED_CURRENCIES` is returned every tick so the
      // backfill orchestrator keeps them all populated regardless of
      // whether any portfolio currently holds that currency. Removes the
      // "first cashflow in a new currency waits 6h" UX hole entirely.
      const keys = await service.discoverKeys();

      expect(keys.sort()).toEqual([
        'AUD',
        'CAD',
        'CHF',
        'CNY',
        'EUR',
        'GBP',
        'HKD',
        'JPY',
      ]);
      expect(keys).not.toContain('USD');
    });

    it('does not query the live tables (no portfolio/balance/position/cashflow/fx scan)', async () => {
      await service.discoverKeys();

      expect(mockPrisma.portfolio.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.balance.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.position.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.cashflow.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.fXConversion.findMany).not.toHaveBeenCalled();
    });
  });

  describe('backfillKey', () => {
    it('returns exhausted with null watermarks when no history exists', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(new Set());
      const res = await service.backfillKey('zzz', FRESH);
      expect(res).toEqual({
        earliestFilled: null,
        latestFilled: null,
        exhausted: true,
      });
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('uses Frankfurter when the currency is supported and upserts points', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2000-01-03', rate: '0.98' },
        { date: '2000-01-04', rate: '0.99' },
      ]);

      const res = await service.backfillKey('eur', FRESH);

      expect(mockFrankfurter.getDailyRates).toHaveBeenCalled();
      expect(mockAlphaVantage.getDailyRates).not.toHaveBeenCalled();
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(res.earliestFilled?.toISOString()).toBe(
        '2000-01-03T00:00:00.000Z',
      );
      expect(res.exhausted).toBe(false);
    });

    it('binds the rate with an explicit ::numeric cast (guards against PG 42804)', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2000-01-03', rate: '0.98' },
      ]);

      await service.backfillKey('eur', FRESH);

      // A bound decimal string is a `text` param; PG will not implicitly
      // coerce text → numeric in the INSERT row list (production 42804).
      const flat = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      expect(flat).toContain('::numeric');
      expect(flat).toContain('::date');
    });

    it('falls back to Alpha Vantage when not covered and key is configured', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(new Set());
      mockAlphaVantage.isConfigured = true;
      mockAlphaVantage.getDailyRates.mockResolvedValue([
        { date: '2010-05-01', rate: '1.23' },
      ]);

      const res = await service.backfillKey('TWD', FRESH);

      expect(mockAlphaVantage.getDailyRates).toHaveBeenCalledWith('TWD');
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
      // Provider starts well after 2000 horizon → EXHAUSTED.
      expect(res.exhausted).toBe(true);
    });

    it('degrades gracefully (no upsert) when uncovered and Alpha Vantage absent', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(new Set());
      mockAlphaVantage.isConfigured = false;

      const res = await service.backfillKey('TWD', FRESH);

      expect(mockAlphaVantage.getDailyRates).not.toHaveBeenCalled();
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      expect(res.exhausted).toBe(true);
    });

    it('EXHAUSTED boundary: data within tolerance of horizon is not exhausted', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2000-01-05', rate: '1' },
      ]);
      const res = await service.backfillKey('EUR', FRESH);
      expect(res.exhausted).toBe(false);
    });

    it('EXHAUSTED boundary: data starting well after horizon is exhausted', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2000-02-01', rate: '1' },
      ]);
      const res = await service.backfillKey('EUR', FRESH);
      expect(res.exhausted).toBe(true);
    });

    it('emits FX_INGESTED_EVENT with quote + earliest written day after upserting', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      // Out of order on purpose — the event must carry the EARLIEST date.
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2000-01-04', rate: '0.99' },
        { date: '2000-01-03', rate: '0.98' },
      ]);

      await service.backfillKey('eur', FRESH);

      expect(mockEvents.emit).toHaveBeenCalledWith(FX_INGESTED_EVENT, {
        quote: 'EUR',
        earliestDay: '2000-01-03',
      });
    });

    it('does not emit an FX event when nothing was written', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(new Set());

      await service.backfillKey('TWD', FRESH);

      expect(mockEvents.emit).not.toHaveBeenCalled();
    });

    it('chunks the upsert across UPSERT_CHUNK (1000) boundary', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      const points = Array.from({ length: 1500 }, (_, i) => ({
        date: `2001-01-01`,
        rate: (1 + i / 1000).toString(),
      }));
      mockFrankfurter.getDailyRates.mockResolvedValue(points);
      await service.backfillKey('EUR', FRESH);
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('resumes from the watermark instead of refetching the full range', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([
        { date: '2024-06-01', rate: '1.07' },
      ]);
      const latest = new Date('2024-06-03T00:00:00.000Z');
      const earliest = new Date('2000-01-03T00:00:00.000Z');

      const res = await service.backfillKey('EUR', {
        earliestFilled: earliest,
        latestFilled: latest,
      });

      const calls = mockFrankfurter.getDailyRates.mock.calls as Array<
        [string, Date, Date]
      >;
      const fromArg = calls[0][1];
      // from = latest - 14d overlap, well after the 2000 horizon.
      expect(fromArg.getTime()).toBe(latest.getTime() - 14 * 86_400_000);
      // overall earliest still the persisted 2000 value → not exhausted.
      expect(res.exhausted).toBe(false);
    });

    it('treats an empty resume fetch as a clean no-op (keeps watermark)', async () => {
      mockFrankfurter.getSupportedCurrencies.mockResolvedValue(
        new Set(['EUR']),
      );
      mockFrankfurter.getDailyRates.mockResolvedValue([]);
      const latest = new Date('2024-06-03T00:00:00.000Z');
      const earliest = new Date('2000-01-03T00:00:00.000Z');

      const res = await service.backfillKey('EUR', {
        earliestFilled: earliest,
        latestFilled: latest,
      });

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      expect(res).toEqual({
        earliestFilled: earliest,
        latestFilled: latest,
        exhausted: false,
      });
    });
  });
});
