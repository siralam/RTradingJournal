import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { StockBackfiller } from './stock-backfiller';
import { PrismaService } from '../prisma/prisma.service';
import {
  YahooProvider,
  DailyHistory,
} from '../market-data/providers/yahoo.provider';
import { SPLIT_INGESTED_EVENT, CLOSE_INGESTED_EVENT } from './events';
import { getStockBenchmarks } from '../common/benchmarks';

const mockPrisma = {
  position: { findMany: jest.fn(), findFirst: jest.fn() },
  // Venue lookup for a venue-suffixed key that could hide a US class share
  // (see symbol-venue.ts). Default: no StockAsset row → key sent to Yahoo unchanged.
  stockAsset: { findUnique: jest.fn().mockResolvedValue(null) },
  $executeRaw: jest.fn(),
};

const mockYahoo = {
  getDailyHistory: jest.fn(),
};

const mockEvents = { emit: jest.fn() };

const FRESH = { earliestFilled: null, latestFilled: null };

/** A DailyHistory with the optional event arrays defaulted to empty. */
const hist = (p: Partial<DailyHistory>): DailyHistory => ({
  currency: null,
  bars: [],
  splits: [],
  dividends: [],
  ...p,
});

describe('StockBackfiller', () => {
  let service: StockBackfiller;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.position.findMany.mockResolvedValue([]);
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        StockBackfiller,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: YahooProvider, useValue: mockYahoo },
        { provide: EventEmitter2, useValue: mockEvents },
      ],
    }).compile();
    service = moduleRef.get(StockBackfiller);
  });

  describe('discoverKeys', () => {
    it('prefers canonicalSymbol, falls back to ticker, dedupes, includes stock benchmarks', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'AAPL', canonicalSymbol: 'AAPL' },
        { ticker: 'AAPL', canonicalSymbol: 'AAPL' },
        { ticker: 'TSMC', canonicalSymbol: '2330.TW' },
        { ticker: 'LEGACY', canonicalSymbol: null },
      ]);
      const keys = await service.discoverKeys();
      const benchmarks = getStockBenchmarks();
      expect(new Set(keys)).toEqual(
        new Set(['2330.TW', 'AAPL', 'LEGACY', ...benchmarks]),
      );
    });

    it('returns the benchmark symbols even when no user holds any stock', async () => {
      mockPrisma.position.findMany.mockResolvedValue([]);
      const keys = await service.discoverKeys();
      const benchmarks = getStockBenchmarks();
      expect(new Set(keys)).toEqual(new Set(benchmarks));
      // Sanity: the set is non-empty (catches an empty SUPPORTED_BENCHMARKS regression).
      expect(keys.length).toBeGreaterThan(0);
    });

    it('does not duplicate a benchmark symbol if a user happens to hold it', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'SPY', canonicalSymbol: 'SPY' },
      ]);
      const keys = await service.discoverKeys();
      const spyCount = keys.filter((k) => k === 'SPY').length;
      expect(spyCount).toBe(1);
    });
  });

  describe('backfillKey — unsettled session bars (ADR-76)', () => {
    afterEach(() => jest.useRealTimers());

    it('drops the in-progress bar when the venue is mid-session', async () => {
      // 2026-09-14 is a Monday. 00:02 UTC is two minutes into Tokyo's session
      // — the real 00:02 backfill tick, which `deferStock` does NOT defer
      // because that gate only covers the US venue. Yahoo's 1d series includes
      // an in-progress candle whose close is the last trade.
      jest.useFakeTimers().setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'JPY',
          bars: [
            { date: '2026-09-11', close: '6636' },
            { date: '2026-09-14', close: '6700' }, // still trading
          ],
        }),
      );

      await service.backfillKey('1329.T', FRESH);

      const sql = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      expect(sql).toContain('2026-09-11');
      // Writing this would assert `isProvisional = false` for a partial day.
      expect(sql).not.toContain('2026-09-14');
      // The watermark must follow the bars actually written, not the fetch.
      const emitted = (
        mockEvents.emit.mock.calls as Array<[string, { earliestDay: string }]>
      ).find((c) => c[0] === CLOSE_INGESTED_EVENT);
      expect(emitted?.[1]).toMatchObject({ earliestDay: '2026-09-11' });
    });

    it('keeps the same-day bar once that venue has closed', async () => {
      // 09:15 UTC Monday: Tokyo closed at 06:00 + 2h grace, so the day's bar
      // is genuinely settled and must NOT be withheld.
      jest.useFakeTimers().setSystemTime(new Date('2026-09-14T09:15:00.000Z'));
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'JPY',
          bars: [{ date: '2026-09-14', close: '6700' }],
        }),
      );

      await service.backfillKey('1329.T', FRESH);

      expect(JSON.stringify(mockPrisma.$executeRaw.mock.calls)).toContain(
        '2026-09-14',
      );
    });

    it('refuses to settle a FRESH key whose bars are all unsettled', async () => {
      // The trap: `processKey` would record DONE/EXHAUSTED with latestFilled
      // null, and the re-claim compares `latestFilled < …`, which is
      // UNKNOWN against NULL — so the key would never be claimed again.
      // Throwing sends it back to PENDING instead.
      jest.useFakeTimers().setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'JPY',
          bars: [{ date: '2026-09-14', close: '6700' }],
        }),
      );

      await expect(service.backfillKey('1329.T', FRESH)).rejects.toThrow(
        /only unsettled session bars/i,
      );
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('still reports a genuinely empty provider response as exhausted', async () => {
      // The discriminator for the test above: "provider has nothing" and
      // "provider has only unsettled bars" must not collapse into one branch.
      jest.useFakeTimers().setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
      mockYahoo.getDailyHistory.mockResolvedValue(hist({ bars: [] }));

      const result = await service.backfillKey('1329.T', FRESH);

      expect(result).toMatchObject({ latestFilled: null, exhausted: true });
    });

    it('treats an all-unsettled response like an empty one (no write, watermark held)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'JPY',
          bars: [{ date: '2026-09-14', close: '6700' }],
        }),
      );

      const result = await service.backfillKey('1329.T', {
        earliestFilled: new Date('2026-09-01T00:00:00.000Z'),
        latestFilled: new Date('2026-09-11T00:00:00.000Z'),
      });

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      // Watermark unchanged — nothing new was actually stored.
      expect(result.latestFilled).toEqual(new Date('2026-09-11T00:00:00.000Z'));
    });
  });

  describe('backfillKey', () => {
    it('queries Yahoo with the dash form for a venue-resolved US class share, storing under the key (see symbol-venue.ts)', async () => {
      // "MKC.V" reads as TSX Venture from the string; the stored venue (US)
      // reveals a NYSE class share, so Yahoo must be asked for "MKC-V" while
      // every stored fact + event keeps the canonical key "MKC.V".
      mockPrisma.stockAsset.findUnique.mockResolvedValueOnce({
        exchange: { exchangeCode: 'US' },
      });
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2026-07-01', close: '71.9' }],
        }),
      );

      await service.backfillKey('MKC.V', FRESH);

      expect(mockYahoo.getDailyHistory).toHaveBeenCalledWith(
        'MKC-V',
        expect.any(Date),
        expect.any(Date),
      );
      // The bar upsert binds the canonical key, not the Yahoo query form.
      const upsertCall = mockPrisma.$executeRaw.mock.calls[0] as unknown[];
      expect(JSON.stringify(upsertCall)).toContain('MKC.V');
      expect(JSON.stringify(upsertCall)).not.toContain('MKC-V');
    });

    it('sends a venue-suffixed key with NO StockAsset row to Yahoo unchanged', async () => {
      // Default mock: stockAsset.findUnique resolves null (no master row) —
      // the venue is unknown, so the key must pass through untranslated.
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'CAD',
          bars: [{ date: '2026-07-01', close: '3.1' }],
        }),
      );

      await service.backfillKey('ABC.V', FRESH);

      expect(mockYahoo.getDailyHistory).toHaveBeenCalledWith(
        'ABC.V',
        expect.any(Date),
        expect.any(Date),
      );
    });

    it('sends a venue-suffixed key with a non-US stored venue to Yahoo unchanged', async () => {
      mockPrisma.stockAsset.findUnique.mockResolvedValueOnce({
        exchange: { exchangeCode: 'HK' },
      });
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'HKD',
          bars: [{ date: '2026-07-01', close: '350' }],
        }),
      );

      await service.backfillKey('700.HK', FRESH);

      expect(mockYahoo.getDailyHistory).toHaveBeenCalledWith(
        '700.HK',
        expect.any(Date),
        expect.any(Date),
      );
    });

    it('upserts bars + splits and reports the run range', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [
            { date: '2000-01-03', close: '1' },
            { date: '2000-01-04', close: '2' },
          ],
          splits: [{ date: '2020-08-31', ratio: '4' }],
        }),
      );

      const res = await service.backfillKey('AAPL', FRESH);

      // 1 bar-chunk upsert + 1 split upsert.
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(res.earliestFilled?.toISOString()).toBe(
        '2000-01-03T00:00:00.000Z',
      );
      expect(res.exhausted).toBe(false);
    });

    it('upserts dividends into the separate dividend_history table (no split, no SPLIT event)', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2024-03-15', close: '500' }],
          dividends: [{ date: '2024-03-15', amount: '1.62' }],
        }),
      );

      await service.backfillKey('SPY', FRESH);

      // 1 bar-chunk upsert + 1 dividend upsert (no split).
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
      const flat = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      // Lands in dividend_history (NOT the stock_split_history table), amount
      // bound verbatim with the ::numeric / ::date casts (decimal contract).
      expect(flat).toContain('dividend_history');
      expect(flat).not.toContain('stock_split_history');
      expect(flat).toContain('1.62');
      expect(flat).toContain('::numeric');
      expect(flat).toContain('::date');
      // A benchmark dividend touches no NAV / position → no SPLIT recompute event.
      expect(mockEvents.emit).not.toHaveBeenCalledWith(
        SPLIT_INGESTED_EVENT,
        expect.anything(),
      );
    });

    it('returns exhausted with null watermarks when Yahoo has no bars (fresh)', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({ currency: null, bars: [], splits: [] }),
      );
      const res = await service.backfillKey('ZZZZ', FRESH);
      expect(res).toEqual({
        earliestFilled: null,
        latestFilled: null,
        exhausted: true,
      });
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('still upserts splits when there are no price bars', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: null,
          bars: [],
          splits: [{ date: '2020-08-31', ratio: '4' }],
        }),
      );
      await service.backfillKey('AAPL', {
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: new Date('2024-01-01T00:00:00.000Z'),
      });
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1); // split only
    });

    it('falls back to the position currency when Yahoo omits it', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: null,
          bars: [{ date: '2010-01-04', close: '5' }],
          splits: [],
        }),
      );
      mockPrisma.position.findFirst.mockResolvedValue({ currency: 'HKD' });

      await service.backfillKey('2828.HK', FRESH);

      expect(mockPrisma.position.findFirst).toHaveBeenCalled();
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('throws (key returns to PENDING) when bars exist but no currency resolves', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: null,
          bars: [{ date: '2010-01-04', close: '5' }],
          splits: [],
        }),
      );
      mockPrisma.position.findFirst.mockResolvedValue(null);

      await expect(service.backfillKey('???', FRESH)).rejects.toThrow(
        /no quote currency/i,
      );
      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('preserves reverse-split ratio direction (<1) from the provider', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2022-07-18', close: '10' }],
          splits: [{ date: '2022-07-18', ratio: '0.125' }], // 1-for-8 reverse
        }),
      );

      await service.backfillKey('XYZ', FRESH);

      const calls = mockPrisma.$executeRaw.mock.calls as Array<unknown[]>;
      // The split upsert targets stock_split_history and binds ratio 0.125
      // verbatim (no inversion).
      const flat = JSON.stringify(calls);
      expect(flat).toContain('stock_split_history');
      expect(flat).toContain('0.125');
    });

    it('binds decimal values with an explicit ::numeric cast (guards against PG 42804)', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2022-07-18', close: '10' }],
          splits: [{ date: '2022-07-18', ratio: '0.125' }],
        }),
      );

      await service.backfillKey('XYZ', FRESH);

      // A bound decimal string is a `text` param; Postgres will not implicitly
      // coerce text → numeric in the INSERT row list. Removing either cast
      // reintroduces the production 42804 failure, so lock both in.
      const flat = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      expect(flat).toContain('::numeric');
      expect(flat).toContain('::date');
    });

    it('is re-runnable: identical input issues the same idempotent upserts', async () => {
      const payload = hist({
        currency: 'USD',
        bars: [{ date: '2001-01-02', close: '3' }],
        splits: [{ date: '2001-06-01', ratio: '2' }],
      });
      mockYahoo.getDailyHistory.mockResolvedValue(payload);

      await service.backfillKey('AAA', FRESH);
      await service.backfillKey('AAA', FRESH);

      // 2 runs × (1 bar chunk + 1 split) = 4 calls, no throw — dedupe is the
      // DB ON CONFLICT (asserted structurally in the SQL).
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(4);
    });

    it('marks EXHAUSTED when bars start well after the 2000 horizon', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2015-03-02', close: '1' }],
          splits: [],
        }),
      );
      const res = await service.backfillKey('NEWCO', FRESH);
      expect(res.exhausted).toBe(true);
    });

    it('resumes from the watermark (from = latest - 14d)', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2024-06-01', close: '9' }],
          splits: [],
        }),
      );
      const latest = new Date('2024-06-10T00:00:00.000Z');

      await service.backfillKey('AAPL', {
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: latest,
      });

      const calls = mockYahoo.getDailyHistory.mock.calls as Array<
        [string, Date, Date]
      >;
      expect(calls[0][1].getTime()).toBe(latest.getTime() - 14 * 86_400_000);
    });
  });

  describe('split-ingested event (decoupled trigger)', () => {
    it('emits SPLIT_INGESTED_EVENT with the ticker key + earliest ex-date after upserting splits', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2020-08-31', close: '129' }],
          // Out of order on purpose — the event must carry the EARLIEST ex-date.
          splits: [
            { date: '2020-08-31', ratio: '4' },
            { date: '2014-06-09', ratio: '7' },
          ],
        }),
      );

      const res = await service.backfillKey('AAPL', FRESH);

      expect(mockEvents.emit).toHaveBeenCalledWith(SPLIT_INGESTED_EVENT, {
        ticker: 'AAPL',
        earliestExDate: '2014-06-09',
      });
      // historical-data does not touch positions itself.
      expect(mockPrisma.position.findMany).not.toHaveBeenCalled();
      expect(res.exhausted).toBe(true); // 2020 > 2000 + tolerance
    });

    it('does not emit a SPLIT event when there are no splits', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          bars: [{ date: '2020-08-31', close: '129' }],
          splits: [],
        }),
      );

      await service.backfillKey('AAPL', FRESH);

      expect(mockEvents.emit).not.toHaveBeenCalledWith(
        SPLIT_INGESTED_EVENT,
        expect.anything(),
      );
    });

    it('emits CLOSE_INGESTED_EVENT with ticker + currency + earliest bar date after upserting bars', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({
          currency: 'USD',
          // Out of order on purpose — the event must carry the EARLIEST bar date.
          bars: [
            { date: '2020-08-31', close: '129' },
            { date: '2020-08-28', close: '125' },
          ],
          splits: [],
        }),
      );

      await service.backfillKey('AAPL', FRESH);

      expect(mockEvents.emit).toHaveBeenCalledWith(CLOSE_INGESTED_EVENT, {
        ticker: 'AAPL',
        currency: 'USD',
        earliestDay: '2020-08-28',
      });
    });

    it('does not emit a CLOSE event when no bars were ingested', async () => {
      mockYahoo.getDailyHistory.mockResolvedValue(
        hist({ currency: 'USD', bars: [], splits: [] }),
      );

      await service.backfillKey('AAPL', FRESH);

      expect(mockEvents.emit).not.toHaveBeenCalledWith(
        CLOSE_INGESTED_EVENT,
        expect.anything(),
      );
    });
  });
});
