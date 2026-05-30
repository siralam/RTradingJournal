import { Prisma } from '@prisma/client';
import {
  HistoricalPriceCache,
  historicalLookupKey,
} from './historical-price-cache.service';

const D = (v: string | number) => new Prisma.Decimal(v);

function makeMocks() {
  const prisma = {
    stockPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
    cryptoPriceHistory: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const redis = {
    mget: jest.fn((keys: string[]) =>
      Promise.resolve(keys.map(() => null as string | null)),
    ),
    set: jest.fn().mockResolvedValue(undefined),
  };
  const cache = new HistoricalPriceCache(
    prisma as unknown as ConstructorParameters<typeof HistoricalPriceCache>[0],
    redis as unknown as ConstructorParameters<typeof HistoricalPriceCache>[1],
  );
  return { prisma, redis, cache };
}

describe('HistoricalPriceCache', () => {
  it('returns an empty map and runs nothing for no lookups', async () => {
    const { prisma, redis, cache } = makeMocks();
    const result = await cache.getCloses([]);
    expect(result.size).toBe(0);
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
    expect(redis.mget).not.toHaveBeenCalled();
  });

  it('resolves a stock miss via nearest-prior close and writes through to Redis', async () => {
    const { prisma, redis, cache } = makeMocks();
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date('2026-01-02T00:00:00.000Z'),
        close: D('470.1'),
      },
      {
        ticker: 'SPY',
        date: new Date('2026-01-09T00:00:00.000Z'),
        close: D('472'),
      },
    ]);

    // 2026-01-05 (Mon) resolves to the 2026-01-02 close (carry-forward).
    const result = await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
    ]);

    const mapKey = historicalLookupKey({
      assetClass: 'STOCK',
      key: 'SPY',
      day: '2026-01-05',
    });
    expect(result.get(mapKey)?.toString()).toBe('470.1');
    // Old day → settled (30d) TTL; value is the raw close string.
    expect(redis.set).toHaveBeenCalledWith(
      'histpx:STOCK:SPY:2026-01-05',
      '470.1',
      30 * 24 * 60 * 60,
    );
  });

  it('returns a cached string hit without touching Postgres', async () => {
    const { prisma, redis, cache } = makeMocks();
    redis.mget.mockResolvedValue(['123.45']);

    const result = await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
    ]);

    const mapKey = historicalLookupKey({
      assetClass: 'STOCK',
      key: 'SPY',
      day: '2026-01-05',
    });
    expect(result.get(mapKey)?.toString()).toBe('123.45');
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('honours the cached null sentinel as a genuine gap (no Postgres, no fabricated 0)', async () => {
    const { prisma, redis, cache } = makeMocks();
    redis.mget.mockResolvedValue(['__GAP__']);

    const result = await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
    ]);

    const mapKey = historicalLookupKey({
      assetClass: 'STOCK',
      key: 'SPY',
      day: '2026-01-05',
    });
    expect(result.has(mapKey)).toBe(true);
    expect(result.get(mapKey)).toBeNull();
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
  });

  it('caches a genuine gap as a short-lived null sentinel (self-heals after backfill)', async () => {
    const { redis, cache } = makeMocks();
    // No history rows → no close on/before the day.
    const result = await cache.getCloses([
      { assetClass: 'STOCK', key: 'NEWBENCH', day: '2026-01-05' },
    ]);

    const mapKey = historicalLookupKey({
      assetClass: 'STOCK',
      key: 'NEWBENCH',
      day: '2026-01-05',
    });
    expect(result.get(mapKey)).toBeNull();
    expect(redis.set).toHaveBeenCalledWith(
      'histpx:STOCK:NEWBENCH:2026-01-05',
      '__GAP__',
      5 * 60,
    );
  });

  it('de-duplicates identical lookups to a single batched cache read of one key', async () => {
    const { redis, cache } = makeMocks();
    redis.mget.mockResolvedValue(['470']);

    await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
    ]);

    expect(redis.mget).toHaveBeenCalledTimes(1);
    expect(redis.mget).toHaveBeenCalledWith(['histpx:STOCK:SPY:2026-01-05']);
  });

  it('uses a 1h TTL for a recent day whose nearest-prior resolution may still move', async () => {
    const { prisma, redis, cache } = makeMocks();
    const today = new Date().toISOString().slice(0, 10);
    prisma.stockPriceHistory.findMany.mockResolvedValue([
      {
        ticker: 'SPY',
        date: new Date(`${today}T00:00:00.000Z`),
        close: D('500'),
      },
    ]);

    await cache.getCloses([{ assetClass: 'STOCK', key: 'SPY', day: today }]);

    expect(redis.set).toHaveBeenCalledWith(
      `histpx:STOCK:SPY:${today}`,
      '500',
      60 * 60,
    );
  });

  it('resolves crypto misses from crypto_price_history by cryptoAssetId', async () => {
    const { prisma, redis, cache } = makeMocks();
    prisma.cryptoPriceHistory.findMany.mockResolvedValue([
      {
        cryptoAssetId: 'asset-btc',
        date: new Date('2026-01-01T00:00:00.000Z'),
        priceUsd: D('60000'),
      },
    ]);

    const result = await cache.getCloses([
      { assetClass: 'CRYPTO', key: 'asset-btc', day: '2026-01-02' },
    ]);

    const mapKey = historicalLookupKey({
      assetClass: 'CRYPTO',
      key: 'asset-btc',
      day: '2026-01-02',
    });
    expect(result.get(mapKey)?.toString()).toBe('60000');
    expect(prisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
    expect(redis.set).toHaveBeenCalledWith(
      'histpx:CRYPTO:asset-btc:2026-01-02',
      '60000',
      30 * 24 * 60 * 60,
    );
  });
});
