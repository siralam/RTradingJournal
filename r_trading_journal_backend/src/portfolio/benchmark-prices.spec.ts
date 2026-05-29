import { Prisma } from '@prisma/client';
import { fetchBenchmarkPrices } from './benchmark-prices';

const D = (v: string | number) => new Prisma.Decimal(v);

// Canonical CryptoAsset ids the symbol-resolution returns in these tests.
// Under the symbol-identity model (ADR-23) the ids are neutral UUIDs; the
// tests only require that crypto_price_history is keyed by whatever id
// `cryptoAsset.findMany` maps the benchmark symbol to.
const BTC_ASSET_ID = 'asset-btc-uuid';
const ETH_ASSET_ID = 'asset-eth-uuid';

function makePrismaMock(
  cryptoAssets: Array<{ id: string; symbol: string }> = [],
) {
  return {
    stockPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
    cryptoPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
    cryptoAsset: { findMany: jest.fn().mockResolvedValue(cryptoAssets) },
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
    expect(prisma.cryptoAsset.findMany).not.toHaveBeenCalled();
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
    // Stock benchmarks never touch the crypto symbol-resolution path.
    expect(prisma.cryptoAsset.findMany).not.toHaveBeenCalled();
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

  it('resolves BTC/ETH benchmarks to canonical CryptoAsset ids by symbol, then queries crypto history', async () => {
    const prisma = makePrismaMock([
      { id: BTC_ASSET_ID, symbol: 'BTC' },
      { id: ETH_ASSET_ID, symbol: 'ETH' },
    ]);
    prisma.cryptoPriceHistory.findMany.mockResolvedValue([
      {
        cryptoAssetId: BTC_ASSET_ID,
        date: new Date('2026-01-01T00:00:00.000Z'),
        priceUsd: D('60000'),
      },
      {
        cryptoAssetId: ETH_ASSET_ID,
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

    // Symbols were resolved to ids via cryptoAsset.findMany (by symbol).
    const assetArg = (
      prisma.cryptoAsset.findMany.mock.calls as [
        { where: { symbol: { in: string[] } } },
      ][]
    )[0][0];
    expect(new Set(assetArg.where.symbol.in)).toEqual(new Set(['BTC', 'ETH']));

    // crypto history queried by the resolved ids — not symbols, not user holdings.
    const cryptoCalls = prisma.cryptoPriceHistory.findMany.mock.calls as [
      { where: { cryptoAssetId: { in: string[] } } },
    ][];
    expect(cryptoCalls[0][0].where.cryptoAssetId.in.sort()).toEqual(
      [BTC_ASSET_ID, ETH_ASSET_ID].sort(),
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
    const prisma = makePrismaMock([{ id: BTC_ASSET_ID, symbol: 'BTC' }]);
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date('2026-01-05T00:00:00.000Z'),
        close: D('470'),
      },
    ]);
    prisma.cryptoPriceHistory.findMany.mockResolvedValue([
      {
        cryptoAssetId: BTC_ASSET_ID,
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
    expect(prisma.stockPriceHistory.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.cryptoPriceHistory.findMany).toHaveBeenCalledTimes(1);
  });

  it('returns null prices when a crypto benchmark has no CryptoAsset row yet (fresh DB)', async () => {
    // cryptoAsset.findMany returns [] → symbol unresolved → null prices, and
    // crypto_price_history is never queried.
    const prisma = makePrismaMock([]);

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
    expect(prisma.cryptoPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('returns null prices when the crypto series is empty despite a resolved asset id', async () => {
    // Asset row exists (symbol resolves) but no price history rows yet.
    const prisma = makePrismaMock([{ id: BTC_ASSET_ID, symbol: 'BTC' }]);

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
