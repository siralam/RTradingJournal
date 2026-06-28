import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BenchmarkHistoryService } from './benchmark-history.service';

const D = (v: string | number) => new Prisma.Decimal(v);

const BTC_ASSET_ID = 'asset-btc-uuid';

const TODAY = new Date().toISOString().slice(0, 10);
const shiftDay = (iso: string, delta: number): string => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const YESTERDAY = shiftDay(TODAY, -1);

function makeService(
  opts: {
    cryptoAssets?: Array<{ id: string; symbol: string }>;
    stockRows?: Array<{ ticker: string; date: Date; close: Prisma.Decimal }>;
    cryptoRows?: Array<{
      cryptoAssetId: string;
      date: Date;
      priceUsd: Prisma.Decimal;
    }>;
    splits?: Array<{ ticker: string; exDate: Date; ratio: Prisma.Decimal }>;
    // Live Redis prices keyed by the resolved live key (stock → ticker,
    // crypto → cryptoAssetId), mirroring getLiveBenchmarkPricesByKey's keys.
    livePrices?: Record<string, number>;
  } = {},
) {
  const prisma = {
    stockPriceHistory: {
      findMany: jest.fn().mockResolvedValue(opts.stockRows ?? []),
    },
    cryptoPriceHistory: {
      findMany: jest.fn().mockResolvedValue(opts.cryptoRows ?? []),
    },
    cryptoAsset: {
      findMany: jest.fn().mockResolvedValue(opts.cryptoAssets ?? []),
    },
    corporateAction: {
      findMany: jest.fn().mockResolvedValue(opts.splits ?? []),
    },
  };
  // Mirrors MarketDataService.getLiveBenchmarkPricesByKey: builds a
  // Map<resolvedKey, Decimal> from the provided live prices (stock → ticker,
  // crypto → cryptoAssetId).
  const getLiveBenchmarkPricesByKey = jest
    .fn()
    .mockImplementation(
      (
        stockSymbols: Iterable<string>,
        cryptoAssetIdBySymbol: ReadonlyMap<string, string>,
      ) => {
        const live = opts.livePrices ?? {};
        const result = new Map<string, Prisma.Decimal>();
        for (const s of stockSymbols) {
          if (live[s] !== undefined) result.set(s, new Prisma.Decimal(live[s]));
        }
        for (const assetId of cryptoAssetIdBySymbol.values()) {
          if (live[assetId] !== undefined) {
            result.set(assetId, new Prisma.Decimal(live[assetId]));
          }
        }
        return Promise.resolve(result);
      },
    );
  const marketData = { getLiveBenchmarkPricesByKey };
  const service = new BenchmarkHistoryService(
    prisma as unknown as ConstructorParameters<
      typeof BenchmarkHistoryService
    >[0],
    marketData as unknown as ConstructorParameters<
      typeof BenchmarkHistoryService
    >[1],
  );
  return { prisma, marketData, service };
}

describe('BenchmarkHistoryService', () => {
  describe('resolveRange', () => {
    const { service } = makeService();

    it('accepts a valid window', () => {
      expect(service.resolveRange('2026-01-01', '2026-01-31')).toEqual({
        fromDay: '2026-01-01',
        toDay: '2026-01-31',
      });
    });

    it('rejects malformed and invalid calendar dates', () => {
      expect(() => service.resolveRange('2026/01/01', '2026-01-31')).toThrow(
        BadRequestException,
      );
      expect(() => service.resolveRange('2026-02-31', '2026-03-01')).toThrow(
        BadRequestException,
      );
    });

    it('rejects from > to', () => {
      expect(() => service.resolveRange('2026-02-01', '2026-01-01')).toThrow(
        BadRequestException,
      );
    });

    it('rejects a future `to`', () => {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      expect(() => service.resolveRange('2026-01-01', tomorrow)).toThrow(
        BadRequestException,
      );
    });

    it('rejects a pathological span', () => {
      expect(() => service.resolveRange('1800-01-01', '2026-01-01')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('getSeries', () => {
    it('returns stock closes as decimal strings, gap days simply absent', async () => {
      const { service } = makeService({
        stockRows: [
          { ticker: 'SPY', date: new Date('2026-01-02'), close: D('475.25') },
          // 2026-01-03/04 weekend — no rows, no fabrication
          { ticker: 'SPY', date: new Date('2026-01-05'), close: D('478.1') },
        ],
      });
      const series = await service.getSeries(
        ['SPY'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series).toEqual([
        {
          symbol: 'SPY',
          points: [
            { date: '2026-01-02', close: '475.25' },
            { date: '2026-01-05', close: '478.1' },
          ],
        },
      ]);
    });

    it('split-adjusts pre-split closes onto the to-day basis, leaves post-split closes raw', async () => {
      const { service } = makeService({
        stockRows: [
          { ticker: 'ARKK', date: new Date('2026-01-02'), close: D('100') },
          // 4:1 forward split effective 2026-01-10
          { ticker: 'ARKK', date: new Date('2026-01-10'), close: D('26') },
        ],
        splits: [
          { ticker: 'ARKK', exDate: new Date('2026-01-10'), ratio: D('4') },
        ],
      });
      const series = await service.getSeries(
        ['ARKK'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series[0].points).toEqual([
        { date: '2026-01-02', close: '25' },
        { date: '2026-01-10', close: '26' },
      ]);
    });

    it('only loads splits with exDate inside (from, to]', async () => {
      const { prisma, service } = makeService({ stockRows: [] });
      await service.getSeries(['SPY'], '2026-01-01', '2026-01-31');
      const calls = prisma.corporateAction.findMany.mock.calls as [
        Prisma.CorporateActionFindManyArgs,
      ][];
      expect(calls).toHaveLength(1);
      expect(calls[0][0].where).toMatchObject({
        type: 'SPLIT',
        exDate: {
          gt: new Date('2026-01-01T00:00:00.000Z'),
          lte: new Date('2026-01-31T23:59:59.999Z'),
        },
      });
    });

    it('resolves crypto symbols via CryptoAsset and serves USD closes', async () => {
      const { service } = makeService({
        cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
        cryptoRows: [
          {
            cryptoAssetId: BTC_ASSET_ID,
            date: new Date('2026-01-01'),
            priceUsd: D('95000.5'),
          },
        ],
      });
      const series = await service.getSeries(
        ['BTC'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series).toEqual([
        {
          symbol: 'BTC',
          points: [{ date: '2026-01-01', close: '95000.5' }],
        },
      ]);
    });

    it('returns an empty series (not an error) for an unresolved crypto symbol', async () => {
      const { prisma, service } = makeService({ cryptoAssets: [] });
      const series = await service.getSeries(
        ['ETH'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series).toEqual([{ symbol: 'ETH', points: [] }]);
      // No crypto-price query when nothing resolved.
      expect(prisma.cryptoPriceHistory.findMany).not.toHaveBeenCalled();
    });

    it('preserves request order and collapses duplicates', async () => {
      const { service } = makeService({
        cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
        stockRows: [
          { ticker: 'QQQ', date: new Date('2026-01-02'), close: D('500') },
        ],
      });
      const series = await service.getSeries(
        ['BTC', 'QQQ', 'BTC'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series.map((s) => s.symbol)).toEqual(['BTC', 'QQQ']);
    });
  });

  describe('getSeries — live intraday terminal (to === today)', () => {
    const from = shiftDay(TODAY, -30);

    it('appends the live price as a today-point for a stock with a recent settled close', async () => {
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${YESTERDAY}T00:00:00.000Z`),
            close: D('475.25'),
          },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([
        { date: YESTERDAY, close: '475.25' },
        { date: TODAY, close: '480.5' },
      ]);
    });

    it('replaces (not duplicates) an already-settled today close with the live price', async () => {
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${TODAY}T00:00:00.000Z`),
            close: D('479'),
          },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([{ date: TODAY, close: '480.5' }]);
    });

    it('does NOT add a today-point for a series with no settled close in the queried range', async () => {
      // A still-backfilling symbol: a lone live point has no re-base base.
      const { service } = makeService({
        stockRows: [],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([]);
    });

    it('does NOT add a today-point when the last settled close is stale (backfill behind)', async () => {
      // Last close 10 days ago → past the normal-market-gap tolerance. Splicing
      // today's live price would jump across a data gap, so the line is left
      // ending at its last settled close (honest gap, never fabricated).
      const stale = shiftDay(TODAY, -10);
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${stale}T00:00:00.000Z`),
            close: D('475.25'),
          },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([{ date: stale, close: '475.25' }]);
    });

    it('splices when the last settled close is exactly at the stale threshold (7 days)', async () => {
      const boundary = shiftDay(TODAY, -7);
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${boundary}T00:00:00.000Z`),
            close: D('475.25'),
          },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([
        { date: boundary, close: '475.25' },
        { date: TODAY, close: '480.5' },
      ]);
    });

    it('does NOT splice when the last settled close is one day past the threshold (8 days)', async () => {
      const past = shiftDay(TODAY, -8);
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${past}T00:00:00.000Z`),
            close: D('475.25'),
          },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([{ date: past, close: '475.25' }]);
    });

    it('leaves the series ending at its last close when the live price is missing', async () => {
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${YESTERDAY}T00:00:00.000Z`),
            close: D('475.25'),
          },
        ],
        livePrices: {}, // benchmark absent from Redis (cold / momentary miss)
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([{ date: YESTERDAY, close: '475.25' }]);
    });

    it('appends a live today-point for a crypto benchmark (keyed by assetId)', async () => {
      const { service } = makeService({
        cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
        cryptoRows: [
          {
            cryptoAssetId: BTC_ASSET_ID,
            date: new Date(`${YESTERDAY}T00:00:00.000Z`),
            priceUsd: D('95000.5'),
          },
        ],
        livePrices: { [BTC_ASSET_ID]: 96000 },
      });
      const series = await service.getSeries(['BTC'], from, TODAY);
      expect(series[0].points).toEqual([
        { date: YESTERDAY, close: '95000.5' },
        { date: TODAY, close: '96000' },
      ]);
    });

    it('split-adjusts the historical closes but NOT the live today-point', async () => {
      // 4:1 split 5 days ago: the pre-split close is adjusted onto today's basis
      // (÷4), the post-split close stays raw, and the live today-point is
      // already on today's basis so it is appended raw (never ÷4).
      const preSplit = shiftDay(TODAY, -10);
      const exDay = shiftDay(TODAY, -5);
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'ARKK',
            date: new Date(`${preSplit}T00:00:00.000Z`),
            close: D('100'),
          },
          {
            ticker: 'ARKK',
            date: new Date(`${YESTERDAY}T00:00:00.000Z`),
            close: D('30'),
          },
        ],
        splits: [
          {
            ticker: 'ARKK',
            exDate: new Date(`${exDay}T00:00:00.000Z`),
            ratio: D('4'),
          },
        ],
        livePrices: { ARKK: 32 },
      });
      const series = await service.getSeries(['ARKK'], from, TODAY);
      expect(series[0].points).toEqual([
        { date: preSplit, close: '25' }, // 100 ÷ 4 (pre-split, adjusted)
        { date: YESTERDAY, close: '30' }, // post-split, raw
        { date: TODAY, close: '32' }, // live, raw (NOT ÷ 4)
      ]);
    });

    it('does not read live prices when the window ends in the past', async () => {
      const { marketData, service } = makeService({
        stockRows: [
          { ticker: 'SPY', date: new Date('2026-01-02'), close: D('475.25') },
        ],
        livePrices: { SPY: 480.5 },
      });
      const series = await service.getSeries(
        ['SPY'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series[0].points).toEqual([
        { date: '2026-01-02', close: '475.25' },
      ]);
      expect(marketData.getLiveBenchmarkPricesByKey).not.toHaveBeenCalled();
    });
  });
});
