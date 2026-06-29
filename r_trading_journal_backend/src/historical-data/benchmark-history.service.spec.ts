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
    dividends?: Array<{ ticker: string; exDate: Date; amount: Prisma.Decimal }>;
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
    dividendHistory: {
      findMany: jest.fn().mockResolvedValue(opts.dividends ?? []),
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

  describe('getSeries — total return (dividends, ADR-47)', () => {
    it('reinvests a dividend at the prior close, lifting subsequent closes', async () => {
      // Flat price 100, a $2 dividend ex 01-06 → prior close 01-02 (100) → +2%.
      const { service } = makeService({
        stockRows: [
          { ticker: 'SPY', date: new Date('2026-01-02'), close: D('100') },
          { ticker: 'SPY', date: new Date('2026-01-06'), close: D('100') },
        ],
        dividends: [
          { ticker: 'SPY', exDate: new Date('2026-01-06'), amount: D('2') },
        ],
      });
      const series = await service.getSeries(
        ['SPY'],
        '2026-01-01',
        '2026-01-31',
      );
      // Price is flat, so the +2% on/after the ex-date is purely the dividend.
      expect(series[0].points).toEqual([
        { date: '2026-01-02', close: '100' },
        { date: '2026-01-06', close: '102' },
      ]);
    });

    it('resolves an early-window dividend prior close from the pre-window buffer', async () => {
      // Window starts Saturday 01-03; first trading day Monday 01-05 carries a
      // dividend whose prior close is Friday 01-02 — BEFORE the window. The
      // buffer load makes it resolvable; the buffer row itself is not emitted.
      const { service } = makeService({
        stockRows: [
          { ticker: 'SPY', date: new Date('2026-01-02'), close: D('100') }, // buffer
          { ticker: 'SPY', date: new Date('2026-01-05'), close: D('100') },
        ],
        dividends: [
          { ticker: 'SPY', exDate: new Date('2026-01-05'), amount: D('2') },
        ],
      });
      const series = await service.getSeries(
        ['SPY'],
        '2026-01-03',
        '2026-01-31',
      );
      // Only the in-window day is emitted, lifted +2% via the buffered prior close.
      // (Without the buffer the prior close would be null → dividend skipped → 100.)
      expect(series[0].points).toEqual([{ date: '2026-01-05', close: '102' }]);
    });

    it('composes an in-window split AND dividend correctly (split-adjusted close × raw-yield factor)', async () => {
      // Raw price is flat in pre-split terms (100, 100, then 50 after a 2:1
      // split) AND a $2 dividend ex 01-05 (prior close 01-02 = 100 → +2%). The
      // displayed TR close = split-adjusted close (÷ratio onto the to-day basis)
      // × the dimensionless reinvestment factor. The factor rides RAW closes;
      // the displayed close is split-adjusted — the two must compose so the line
      // is FLAT at the split-adjusted level except for the +2% dividend step.
      const { service } = makeService({
        stockRows: [
          { ticker: 'ARKK', date: new Date('2026-01-02'), close: D('100') },
          { ticker: 'ARKK', date: new Date('2026-01-05'), close: D('100') },
          { ticker: 'ARKK', date: new Date('2026-01-12'), close: D('50') }, // post 2:1
        ],
        splits: [
          { ticker: 'ARKK', exDate: new Date('2026-01-12'), ratio: D('2') },
        ],
        dividends: [
          { ticker: 'ARKK', exDate: new Date('2026-01-05'), amount: D('2') },
        ],
      });
      const series = await service.getSeries(
        ['ARKK'],
        '2026-01-01',
        '2026-01-31',
      );
      // 01-02: 100 ÷ 2 (split) × 1 (pre-dividend) = 50.
      // 01-05: 100 ÷ 2 × 1.02 (dividend) = 51.
      // 01-12: 50 ÷ 1 (split on this day excluded, half-open) × 1.02 = 51.
      // → split-adjusted price flat at 50, lifted +2% from the ex-date onward.
      expect(series[0].points).toEqual([
        { date: '2026-01-02', close: '50' },
        { date: '2026-01-05', close: '51' },
        { date: '2026-01-12', close: '51' },
      ]);
    });

    it('does not query dividend_history for a crypto-only request', async () => {
      const { prisma, service } = makeService({
        cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
        cryptoRows: [
          {
            cryptoAssetId: BTC_ASSET_ID,
            date: new Date('2026-01-02'),
            priceUsd: D('95000'),
          },
        ],
      });
      const series = await service.getSeries(
        ['BTC'],
        '2026-01-01',
        '2026-01-31',
      );
      expect(series[0].points).toEqual([
        { date: '2026-01-02', close: '95000' },
      ]);
      // No stock symbols → no dividend (or split) query.
      expect(prisma.dividendHistory.findMany).not.toHaveBeenCalled();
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

    it('scales the live today-point by the total-return factor (ADR-47)', async () => {
      // A $5 dividend ex (today-25) over a prior close of 100 → factor 1.05 for
      // every day on/after the ex-date, including today's live point.
      const priorDay = shiftDay(TODAY, -29);
      const exDay = shiftDay(TODAY, -25);
      const { service } = makeService({
        stockRows: [
          {
            ticker: 'SPY',
            date: new Date(`${priorDay}T00:00:00.000Z`),
            close: D('100'),
          },
          {
            ticker: 'SPY',
            date: new Date(`${YESTERDAY}T00:00:00.000Z`),
            close: D('100'),
          },
        ],
        dividends: [
          {
            ticker: 'SPY',
            exDate: new Date(`${exDay}T00:00:00.000Z`),
            amount: D('5'),
          },
        ],
        livePrices: { SPY: 200 },
      });
      const series = await service.getSeries(['SPY'], from, TODAY);
      expect(series[0].points).toEqual([
        { date: priorDay, close: '100' }, // before ex-date → factor 1
        { date: YESTERDAY, close: '105' }, // on/after ex-date → ×1.05
        { date: TODAY, close: '210' }, // live 200 ×1.05 (NOT raw 200)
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
