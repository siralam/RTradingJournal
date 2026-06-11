import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BenchmarkHistoryService } from './benchmark-history.service';

const D = (v: string | number) => new Prisma.Decimal(v);

const BTC_ASSET_ID = 'asset-btc-uuid';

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
  const service = new BenchmarkHistoryService(
    prisma as unknown as ConstructorParameters<
      typeof BenchmarkHistoryService
    >[0],
  );
  return { prisma, service };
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
});
