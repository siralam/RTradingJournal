import { Prisma } from '@prisma/client';
import { fetchBenchmarkPrices } from './benchmark-prices';
import { BENCHMARK_CRYPTO_ASSET_IDS } from '../common/benchmarks';

const D = (v: string | number) => new Prisma.Decimal(v);

function makePrismaMock() {
  return {
    stockPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
    cryptoPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('fetchBenchmarkPrices', () => {
  it('returns null prices for positions with no benchmark and runs zero DB queries', async () => {
    const prisma = makePrismaMock();
    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p1',
          benchmark: null,
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-03-01T00:00:00.000Z',
        },
      ],
    );
    expect(result.get('p1')).toEqual({ atEntry: null, atWindowEnd: null });
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
    expect(prisma.cryptoPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('returns nearest-prior close for a stock benchmark (weekend entry resolves to Friday close)', async () => {
    // 2026-01-03 is a Saturday; nearest prior is 2026-01-02 (Friday).
    const prisma = makePrismaMock();
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date('2026-01-02T00:00:00.000Z'),
        close: D('470.10'),
      },
      {
        ticker: 'SPY',
        date: new Date('2026-03-01T00:00:00.000Z'),
        close: D('485.50'),
      },
    ]);

    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p1',
          benchmark: 'SPY',
          entryDate: '2026-01-03T15:00:00.000Z',
          windowEndDate: '2026-03-01T15:00:00.000Z',
        },
      ],
    );

    expect(result.get('p1')?.atEntry?.toString()).toBe('470.1');
    expect(result.get('p1')?.atWindowEnd?.toString()).toBe('485.5');
  });

  it('returns null for entry-date predating the benchmark series (series starts later)', async () => {
    const prisma = makePrismaMock();
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'ARKK',
        date: new Date('2024-01-02T00:00:00.000Z'),
        close: D('50'),
      },
    ]);

    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p1',
          benchmark: 'ARKK',
          entryDate: '2010-01-01T00:00:00.000Z',
          windowEndDate: '2024-01-02T00:00:00.000Z',
        },
      ],
    );

    expect(result.get('p1')?.atEntry).toBeNull();
    expect(result.get('p1')?.atWindowEnd?.toString()).toBe('50');
  });

  it('routes BTC/ETH benchmarks to the crypto-history table by deterministic asset id', async () => {
    const prisma = makePrismaMock();
    prisma.cryptoPriceHistory.findMany.mockResolvedValue([
      {
        cryptoAssetId: BENCHMARK_CRYPTO_ASSET_IDS.BTC,
        date: new Date('2026-01-01T00:00:00.000Z'),
        priceUsd: D('60000'),
      },
      {
        cryptoAssetId: BENCHMARK_CRYPTO_ASSET_IDS.ETH,
        date: new Date('2026-01-01T00:00:00.000Z'),
        priceUsd: D('3200'),
      },
    ]);

    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p-btc',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'p-eth',
          benchmark: 'ETH',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-01T00:00:00.000Z',
        },
      ],
    );

    expect(result.get('p-btc')?.atEntry?.toString()).toBe('60000');
    expect(result.get('p-eth')?.atEntry?.toString()).toBe('3200');
    // The query targeted ONLY the benchmark crypto asset ids — not user holdings.
    const cryptoCalls = prisma.cryptoPriceHistory.findMany.mock.calls as [
      { where: { cryptoAssetId: { in: string[] } } },
    ][];
    expect(cryptoCalls[0][0].where.cryptoAssetId.in.sort()).toEqual(
      [BENCHMARK_CRYPTO_ASSET_IDS.BTC, BENCHMARK_CRYPTO_ASSET_IDS.ETH].sort(),
    );
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('batches multiple positions of the same benchmark into a single DB hit', async () => {
    const prisma = makePrismaMock();
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date('2026-01-02T00:00:00.000Z'),
        close: D('470'),
      },
      {
        ticker: 'SPY',
        date: new Date('2026-02-02T00:00:00.000Z'),
        close: D('480'),
      },
    ]);

    await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p1',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-02T00:00:00.000Z',
        },
        {
          id: 'p2',
          benchmark: 'SPY',
          entryDate: '2026-01-02T00:00:00.000Z',
          windowEndDate: '2026-02-02T00:00:00.000Z',
        },
      ],
    );

    // One round-trip for the entire batch.
    expect(prisma.stockPriceHistory.findMany).toHaveBeenCalledTimes(1);
  });

  it('handles a mixed stock + crypto batch in parallel and merges resolvers correctly', async () => {
    const prisma = makePrismaMock();
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date('2026-01-05T00:00:00.000Z'),
        close: D('470'),
      },
    ]);
    prisma.cryptoPriceHistory.findMany.mockResolvedValue([
      {
        cryptoAssetId: BENCHMARK_CRYPTO_ASSET_IDS.BTC,
        date: new Date('2026-01-05T00:00:00.000Z'),
        priceUsd: D('60000'),
      },
    ]);

    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p-spy',
          benchmark: 'SPY',
          entryDate: '2026-01-05T00:00:00.000Z',
          windowEndDate: '2026-01-05T00:00:00.000Z',
        },
        {
          id: 'p-btc',
          benchmark: 'BTC',
          entryDate: '2026-01-05T00:00:00.000Z',
          windowEndDate: '2026-01-05T00:00:00.000Z',
        },
      ],
    );

    expect(result.get('p-spy')?.atEntry?.toString()).toBe('470');
    expect(result.get('p-btc')?.atEntry?.toString()).toBe('60000');
    // Two parallel round-trips — one per asset class.
    expect(prisma.stockPriceHistory.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.cryptoPriceHistory.findMany).toHaveBeenCalledTimes(1);
  });

  it('returns null prices when the series is empty (e.g. seed migration not yet run)', async () => {
    const prisma = makePrismaMock();
    // Empty rows — backfill hasn't populated this symbol yet.

    const result = await fetchBenchmarkPrices(
      prisma as unknown as Parameters<typeof fetchBenchmarkPrices>[0],
      [
        {
          id: 'p1',
          benchmark: 'BTC',
          entryDate: '2026-01-01T00:00:00.000Z',
          windowEndDate: '2026-01-02T00:00:00.000Z',
        },
      ],
    );

    expect(result.get('p1')).toEqual({ atEntry: null, atWindowEnd: null });
  });
});
