import { Prisma } from '@prisma/client';
import { BenchmarkPriceService } from './benchmark-price.service';
import { HistoricalPriceCache } from '../historical-data/historical-price-cache.service';

const D = (v: string | number) => new Prisma.Decimal(v);

const BTC_ASSET_ID = 'asset-btc-uuid';

/**
 * Mirror MarketDataService.getLiveBenchmarkPricesByKey: a `{ key: price }` map
 * (keyed by the resolved live key — stock → ticker, crypto → cryptoAssetId)
 * becomes a `Map<key, Decimal>`.
 */
function liveMap(prices: Record<string, number>): Map<string, Prisma.Decimal> {
  return new Map(
    Object.entries(prices).map(([k, price]) => [k, new Prisma.Decimal(price)]),
  );
}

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
    live?: Record<string, number>;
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
  const redis = {
    mget: jest.fn((keys: string[]) => Promise.resolve(keys.map(() => null))),
    set: jest.fn().mockResolvedValue(undefined),
  };
  const marketData = {
    getLiveBenchmarkPricesByKey: jest
      .fn()
      .mockResolvedValue(liveMap(opts.live ?? {})),
  };
  const historicalCache = new HistoricalPriceCache(
    prisma as unknown as ConstructorParameters<typeof HistoricalPriceCache>[0],
    redis as unknown as ConstructorParameters<typeof HistoricalPriceCache>[1],
  );
  const service = new BenchmarkPriceService(
    prisma as unknown as ConstructorParameters<typeof BenchmarkPriceService>[0],
    historicalCache,
    marketData as unknown as ConstructorParameters<
      typeof BenchmarkPriceService
    >[2],
  );
  return { prisma, redis, marketData, service };
}

describe('BenchmarkPriceService', () => {
  it('returns null prices for positions with no benchmark and runs no live/DB calls', async () => {
    const { prisma, marketData, service } = makeService();
    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'p1',
          benchmark: null,
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-03-01T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: true },
    );
    expect(result.get('p1')).toEqual({ atEntry: null, atWindowEnd: null });
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
    expect(marketData.getLiveBenchmarkPricesByKey).not.toHaveBeenCalled();
  });

  it('closed path: atEntry + atWindowEnd both from nearest-prior historical close', async () => {
    const { marketData, service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('490'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-03T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('470');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('490');
    // Closed path never reads live prices.
    expect(marketData.getLiveBenchmarkPricesByKey).not.toHaveBeenCalled();
  });

  it('open path: prefers the live price for the window-end', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
      ],
      live: { SPY: 512 },
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('o1')?.atEntry?.toString()).toBe('470');
    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('512');
  });

  it('open path: falls back to the historical close when the live price is missing', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date(`${today}T00:00:00.000Z`),
          close: D('488'),
        },
      ],
      live: {}, // no SPY live price
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('488');
  });

  it('split-adjusts the raw entry close onto the window-end basis (forward split)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('120'),
        },
      ],
      splits: [
        // 4-for-1 split with ex-date inside (entry, windowEnd].
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // raw 480 ÷ 4 = 120 → identical basis to the post-split 120 close (0% return).
    expect(result.get('c1')?.atEntry?.toString()).toBe('120');
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('120');
  });

  it('does not apply a split whose ex-date is outside the (entry, windowEnd] window', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('490'),
        },
      ],
      splits: [
        // Ex-date BEFORE entry → already reflected in the entry close, no adjust.
        {
          ticker: 'SPY',
          exDate: new Date('2025-12-01T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('480');
  });

  it('applies a reverse split (ratio < 1) by dividing the entry close up', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('10'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        // 1-for-10 reverse split → ratio 0.1; raw 10 ÷ 0.1 = 100 (post-split basis).
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('0.1'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('compounds multiple splits inside the window (cumulative product)', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('600'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-03-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        // 2-for-1 then 3-for-1 → cumulative 6×; raw 600 ÷ 6 = 100.
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('2'),
        },
        {
          ticker: 'SPY',
          exDate: new Date('2026-03-01T00:00:00.000Z'),
          ratio: D('3'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-03-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('excludes a split whose ex-date equals the entry day but includes one equal to the window-end day', async () => {
    // entryDay split (== entry) → already in the entry close, excluded.
    // windowEndDay split (== end) → the window-end close is post-split, included.
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('400'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-20T00:00:00.000Z'),
          close: D('100'),
        },
      ],
      splits: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-01-02T00:00:00.000Z'), // == entryDay → exclude
          ratio: D('5'),
        },
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-20T00:00:00.000Z'), // == windowEndDay → include
          ratio: D('4'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-20T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    // Only the window-end split applies: raw 400 ÷ 4 = 100.
    expect(result.get('c1')?.atEntry?.toString()).toBe('100');
  });

  it('open path: split-adjusts the entry close even when the window-end uses the historical live-miss fallback', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'SPY',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D('480'),
        },
        {
          ticker: 'SPY',
          date: new Date(`${today}T00:00:00.000Z`),
          close: D('120'),
        },
      ],
      // Split with ex-date between entry and today; live SPY price absent →
      // window-end falls back to the historical 120 close.
      splits: [
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ],
      live: {},
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'o1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: new Date().toISOString(),
        },
      ],
      { liveWindowEnd: true },
    );

    // raw 480 ÷ 4 = 120 entry, fallback window-end 120 → 0% (matched basis).
    expect(result.get('o1')?.atEntry?.toString()).toBe('120');
    expect(result.get('o1')?.atWindowEnd?.toString()).toBe('120');
  });

  it('resolves a crypto benchmark by symbol and never split-adjusts it', async () => {
    const { prisma, service } = makeService({
      cryptoAssets: [{ id: BTC_ASSET_ID, symbol: 'BTC' }],
      cryptoRows: [
        {
          cryptoAssetId: BTC_ASSET_ID,
          date: new Date('2026-01-01T00:00:00.000Z'),
          priceUsd: D('60000'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'b1',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-01T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('b1')?.atEntry?.toString()).toBe('60000');
    // Crypto never queries corporate actions / stock history.
    expect(prisma.corporateAction.findMany).not.toHaveBeenCalled();
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('returns null prices for a crypto benchmark with no CryptoAsset row yet (fresh DB)', async () => {
    const { prisma, service } = makeService({ cryptoAssets: [] });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'b1',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: true },
    );

    expect(result.get('b1')).toEqual({ atEntry: null, atWindowEnd: null });
    expect(prisma.cryptoPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('returns null atEntry when the entry day predates the benchmark series', async () => {
    const { service } = makeService({
      stockRows: [
        {
          ticker: 'ARKK',
          date: new Date('2024-01-02T00:00:00.000Z'),
          close: D('50'),
        },
      ],
    });

    const result = await service.fetchBenchmarkPrices(
      [
        {
          id: 'c1',
          benchmark: 'ARKK',
          entryDate: '2010-01-01T00:00:00.000Z',
          windowEndDate: '2024-01-02T00:00:00.000Z',
        },
      ],
      { liveWindowEnd: false },
    );

    expect(result.get('c1')?.atEntry).toBeNull();
    expect(result.get('c1')?.atWindowEnd?.toString()).toBe('50');
  });
});
