import { Test, TestingModule } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CryptoBackfiller } from './crypto-backfiller';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoCompareProvider } from './providers/cryptocompare.provider';
import { BinanceProvider } from './providers/binance.provider';
import { getCryptoBenchmarks } from '../common/benchmarks';
import { CRYPTO_INGESTED_EVENT } from './events';

const mockPrisma = {
  position: { findMany: jest.fn() },
  cryptoAsset: { findUnique: jest.fn(), findMany: jest.fn() },
  cryptoProviderMapping: { findMany: jest.fn() },
  $executeRaw: jest.fn(),
};

const mockCc = { getDailyPrices: jest.fn() };
const mockBn = { getDailyPrices: jest.fn() };
const mockEvents = { emit: jest.fn() };

const FRESH = { earliestFilled: null, latestFilled: null };

describe('CryptoBackfiller', () => {
  let service: CryptoBackfiller;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.cryptoAsset.findUnique.mockResolvedValue({ symbol: 'btc' });
    mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
    mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        CryptoBackfiller,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CryptoCompareProvider, useValue: mockCc },
        { provide: BinanceProvider, useValue: mockBn },
        { provide: EventEmitter2, useValue: mockEvents },
      ],
    }).compile();
    service = moduleRef.get(CryptoBackfiller);
  });

  describe('discoverKeys', () => {
    it('returns distinct non-null cryptoAssetIds, plus benchmark asset ids resolved by symbol', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { cryptoAssetId: 'a' },
        { cryptoAssetId: 'b' },
        { cryptoAssetId: null },
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'asset-btc' },
        { id: 'asset-eth' },
      ]);
      expect(new Set(await service.discoverKeys())).toEqual(
        new Set(['a', 'b', 'asset-btc', 'asset-eth']),
      );
      const findManyArg = (
        mockPrisma.cryptoAsset.findMany.mock.calls as [
          { where: { symbol: { in: string[] } } },
        ][]
      )[0][0];
      expect(new Set(findManyArg.where.symbol.in)).toEqual(
        new Set(getCryptoBenchmarks()),
      );
    });

    it('returns the resolved benchmark asset ids even when no user holds any crypto', async () => {
      mockPrisma.position.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'asset-btc' },
        { id: 'asset-eth' },
      ]);
      expect(new Set(await service.discoverKeys())).toEqual(
        new Set(['asset-btc', 'asset-eth']),
      );
    });

    it('skips a benchmark whose CryptoAsset row does not exist yet (fresh DB)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([{ cryptoAssetId: 'a' }]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([{ id: 'asset-btc' }]);
      expect(new Set(await service.discoverKeys())).toEqual(
        new Set(['a', 'asset-btc']),
      );
    });

    it('does not duplicate a benchmark id if a user happens to hold it', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { cryptoAssetId: 'asset-btc' },
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([{ id: 'asset-btc' }]);
      const keys = await service.discoverKeys();
      expect(keys.filter((k) => k === 'asset-btc').length).toBe(1);
    });
  });

  describe('backfillKey', () => {
    it('derives symbols from CryptoAsset.symbol and uses CryptoCompare first', async () => {
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2013-04-28', priceUsd: '135.3' },
        { date: '2013-04-29', priceUsd: '141.96' },
      ]);

      const res = await service.backfillKey('btc-id', FRESH);

      expect(mockCc.getDailyPrices).toHaveBeenCalledWith(
        'BTC',
        expect.any(Date),
        expect.any(Date),
      );
      expect(mockBn.getDailyPrices).not.toHaveBeenCalled();
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
      expect(res.earliestFilled?.toISOString()).toBe(
        '2013-04-28T00:00:00.000Z',
      );
      // 2013 start is well after the 2000 horizon.
      expect(res.exhausted).toBe(true);
    });

    it('emits CRYPTO_INGESTED_EVENT with the asset id + earliest written day after upserting', async () => {
      // Out of order on purpose — the event must carry the EARLIEST date.
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2013-04-29', priceUsd: '141.96' },
        { date: '2013-04-28', priceUsd: '135.3' },
      ]);

      await service.backfillKey('btc-id', FRESH);

      expect(mockEvents.emit).toHaveBeenCalledWith(CRYPTO_INGESTED_EVENT, {
        cryptoAssetId: 'btc-id',
        earliestDay: '2013-04-28',
      });
    });

    it('does not emit a CRYPTO event when nothing was written', async () => {
      mockCc.getDailyPrices.mockResolvedValue([]);
      mockBn.getDailyPrices.mockResolvedValue([]);

      await service.backfillKey('btc-id', FRESH);

      expect(mockEvents.emit).not.toHaveBeenCalled();
    });

    it('binds priceUsd with an explicit ::numeric cast (guards against PG 42804)', async () => {
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2013-04-28', priceUsd: '135.3' },
      ]);

      await service.backfillKey('btc-id', FRESH);

      // A bound decimal string is a `text` param; PG will not implicitly
      // coerce text → numeric in the INSERT row list (production 42804).
      const flat = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      expect(flat).toContain('::numeric');
      expect(flat).toContain('::date');
    });

    it('falls back to Binance (<SYMBOL>USDT) when CryptoCompare is empty', async () => {
      mockCc.getDailyPrices.mockResolvedValue([]);
      mockBn.getDailyPrices.mockResolvedValue([
        { date: '2020-01-01', priceUsd: '7200.00000000' },
      ]);

      await service.backfillKey('btc-id', FRESH);

      expect(mockBn.getDailyPrices).toHaveBeenCalledWith(
        'BTCUSDT',
        expect.any(Date),
        expect.any(Date),
      );
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('prefers CryptoProviderMapping override symbols', async () => {
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          provider: 'cryptocompare',
          providerSymbol: 'XBT',
          providerAssetId: null,
          providerPair: null,
        },
        {
          provider: 'binance',
          providerSymbol: null,
          providerAssetId: null,
          providerPair: 'BTCBUSD',
        },
      ]);
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2015-01-01', priceUsd: '300' },
      ]);

      await service.backfillKey('btc-id', FRESH);

      expect(mockCc.getDailyPrices).toHaveBeenCalledWith(
        'XBT',
        expect.any(Date),
        expect.any(Date),
      );
    });

    it('treats a blank mapping symbol as absent and falls back to the asset symbol', async () => {
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          provider: 'cryptocompare',
          providerSymbol: '   ',
          providerAssetId: '',
          providerPair: null,
        },
      ]);
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2015-01-01', priceUsd: '300' },
      ]);

      await service.backfillKey('btc-id', FRESH);

      expect(mockCc.getDailyPrices).toHaveBeenCalledWith(
        'BTC',
        expect.any(Date),
        expect.any(Date),
      );
    });

    it('returns exhausted/null when no symbol can be resolved', async () => {
      mockPrisma.cryptoAsset.findUnique.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);

      const res = await service.backfillKey('mystery', FRESH);

      expect(res).toEqual({
        earliestFilled: null,
        latestFilled: null,
        exhausted: true,
      });
      expect(mockCc.getDailyPrices).not.toHaveBeenCalled();
      expect(mockBn.getDailyPrices).not.toHaveBeenCalled();
    });

    it('empty resume keeps the watermark (clean no-op)', async () => {
      mockCc.getDailyPrices.mockResolvedValue([]);
      mockBn.getDailyPrices.mockResolvedValue([]);
      const earliest = new Date('2013-04-28T00:00:00.000Z');
      const latest = new Date('2024-01-01T00:00:00.000Z');

      const res = await service.backfillKey('btc-id', {
        earliestFilled: earliest,
        latestFilled: latest,
      });

      expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
      expect(res).toEqual({
        earliestFilled: earliest,
        latestFilled: latest,
        exhausted: true, // 2013 > 2000 + tolerance
      });
    });

    describe("today's unfinished candle", () => {
      afterEach(() => jest.useRealTimers());

      it('never saves the candle for the UTC day still trading', async () => {
        // 00:02 UTC on 09-14: 09-13 has just finished, 09-14 has just begun.
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([
          { date: '2026-09-12', priceUsd: '2525.93' },
          { date: '2026-09-13', priceUsd: '2485.00' },
          { date: '2026-09-14', priceUsd: '2486.10' }, // 2 minutes old
        ]);

        const res = await service.backfillKey('eth-id', {
          earliestFilled: new Date('2013-04-28T00:00:00.000Z'),
          latestFilled: new Date('2026-09-12T00:00:00.000Z'),
        });

        const sql = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
        expect(sql).toContain('2026-09-13');
        expect(sql).not.toContain('2026-09-14');
        expect(sql).not.toContain('2486.10');
        // The watermark stops at the last FINISHED day, so tomorrow's tick sees
        // this key as behind and claims it again.
        expect(res.latestFilled?.toISOString()).toBe(
          '2026-09-13T00:00:00.000Z',
        );
      });

      it('applies the same rule to the Binance fallback', async () => {
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T12:00:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([]);
        mockBn.getDailyPrices.mockResolvedValue([
          { date: '2026-09-13', priceUsd: '76813.26' },
          { date: '2026-09-14', priceUsd: '77001.00' },
        ]);

        const res = await service.backfillKey('btc-id', FRESH);

        const sql = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
        expect(sql).not.toContain('2026-09-14');
        expect(res.latestFilled?.toISOString()).toBe(
          '2026-09-13T00:00:00.000Z',
        );
      });

      it("keeps a key with only today's candle retryable instead of settling it dead", async () => {
        // A null-watermark key recorded as settled can never be re-claimed
        // (NULL comparison in the claim's claim), so it must stay PENDING.
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T12:00:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([
          { date: '2026-09-14', priceUsd: '1.23' },
        ]);
        mockBn.getDailyPrices.mockResolvedValue([]);

        await expect(service.backfillKey('new-coin', FRESH)).rejects.toThrow(
          /unfinished candle/,
        );
        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
        expect(mockEvents.emit).not.toHaveBeenCalled();
      });

      it("still tries Binance when CryptoCompare holds only today's candle", async () => {
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T12:00:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([
          { date: '2026-09-14', priceUsd: '1.23' },
        ]);
        mockBn.getDailyPrices.mockResolvedValue([
          { date: '2026-09-12', priceUsd: '1.10' },
          { date: '2026-09-13', priceUsd: '1.20' },
        ]);

        const res = await service.backfillKey('new-coin', FRESH);

        expect(mockBn.getDailyPrices).toHaveBeenCalled();
        expect(res.latestFilled?.toISOString()).toBe(
          '2026-09-13T00:00:00.000Z',
        );
      });

      it('reports the earliest FINISHED day it wrote, never a dropped one', async () => {
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T00:02:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([
          { date: '2026-09-14', priceUsd: '2486.10' },
          { date: '2026-09-13', priceUsd: '2485.00' },
        ]);

        const res = await service.backfillKey('eth-id', {
          earliestFilled: new Date('2013-04-28T00:00:00.000Z'),
          latestFilled: new Date('2026-09-12T00:00:00.000Z'),
        });

        expect(mockEvents.emit).toHaveBeenCalledWith(CRYPTO_INGESTED_EVENT, {
          cryptoAssetId: 'eth-id',
          earliestDay: '2026-09-13',
        });
        expect(res.latestFilled?.toISOString()).toBe(
          '2026-09-13T00:00:00.000Z',
        );
      });

      it("keeps the existing watermark when only today's candle came back", async () => {
        jest
          .useFakeTimers()
          .setSystemTime(new Date('2026-09-14T12:00:00.000Z'));
        mockCc.getDailyPrices.mockResolvedValue([
          { date: '2026-09-14', priceUsd: '2486.10' },
        ]);
        mockBn.getDailyPrices.mockResolvedValue([]);
        const watermark = {
          earliestFilled: new Date('2013-04-28T00:00:00.000Z'),
          latestFilled: new Date('2026-09-13T00:00:00.000Z'),
        };

        const res = await service.backfillKey('eth-id', watermark);

        expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
        expect(res.latestFilled).toEqual(watermark.latestFilled);
      });
    });

    it('resumes from the watermark (from = latest - 14d)', async () => {
      mockCc.getDailyPrices.mockResolvedValue([
        { date: '2024-06-01', priceUsd: '60000' },
      ]);
      const latest = new Date('2024-06-20T00:00:00.000Z');

      await service.backfillKey('btc-id', {
        earliestFilled: new Date('2013-04-28T00:00:00.000Z'),
        latestFilled: latest,
      });

      const calls = mockCc.getDailyPrices.mock.calls as Array<
        [string, Date, Date]
      >;
      expect(calls[0][1].getTime()).toBe(latest.getTime() - 14 * 86_400_000);
    });
  });
});
