import { Prisma } from '@prisma/client';
import {
  HistoricalPriceCache,
  historicalLookupKey,
} from './historical-price-cache.service';
import {
  createNearestPriorQueryRaw,
  queriedTable,
  requestedPairs,
} from '../../test/support/nearest-prior-query.mock';

const D = (v: string | number) => new Prisma.Decimal(v);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * The nearest-prior resolution itself now lives in SQL (a `LEFT JOIN LATERAL`
 * per asset class), so these unit tests cover the parts around it: the Redis
 * pass, de-duplication, the null sentinel, the TTL bands, and the mapping of
 * query rows back onto lookups. Carry-forward over a sparse series is covered
 * against a real hypertable in
 * `test/integration/historical-price-cache.int-spec.ts` — a green run here is
 * NOT evidence that a SQL edit is safe (the double re-derives the answer from
 * the pure resolver, see its docblock).
 */
function makeMocks() {
  const queryRaw = createNearestPriorQueryRaw();
  const prisma = { $queryRaw: queryRaw };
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
  return { prisma, redis, cache, queryRaw };
}

describe('HistoricalPriceCache', () => {
  it('returns an empty map and runs nothing for no lookups', async () => {
    const { redis, queryRaw, cache } = makeMocks();
    const result = await cache.getCloses([]);
    expect(result.size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(redis.mget).not.toHaveBeenCalled();
  });

  it('resolves a stock miss from the query and writes through to Redis', async () => {
    const { redis, cache, queryRaw } = makeMocks();
    queryRaw.setStockRows([
      { ticker: 'SPY', date: day('2026-01-05'), close: D('470.1') },
    ]);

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

  it('asks the database for exactly the missed pairs, not a date range', async () => {
    const { cache, queryRaw } = makeMocks();
    queryRaw.setStockRows([
      { ticker: 'SPY', date: day('2020-01-02'), close: D('300') },
      { ticker: 'SPY', date: day('2026-01-05'), close: D('470.1') },
    ]);

    await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2020-01-02' },
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
    ]);

    // One query for the whole miss set, carrying one pair per lookup — the
    // property that keeps the cost proportional to lookups rather than to how
    // much history the ticker has accumulated.
    const stockCalls = (queryRaw.mock.calls as unknown[][]).filter((c) =>
      queriedTable(c, 'stock_price_history'),
    );
    expect(stockCalls).toHaveLength(1);
    expect(requestedPairs(stockCalls[0])).toEqual([
      ['SPY', '2020-01-02'],
      ['SPY', '2026-01-05'],
    ]);
  });

  it('returns a cached string hit without touching Postgres', async () => {
    const { redis, queryRaw, cache } = makeMocks();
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
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('honours the cached null sentinel as a genuine gap (no Postgres, no fabricated 0)', async () => {
    const { redis, queryRaw, cache } = makeMocks();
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
    expect(queryRaw).not.toHaveBeenCalled();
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

  it('throws rather than inventing a gap when the query omits a requested pair', async () => {
    const { cache, queryRaw } = makeMocks();
    queryRaw.setOmittedPairs(['SPY|2026-01-05']);

    await expect(
      cache.getCloses([{ assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' }]),
    ).rejects.toThrow('STOCK:SPY:2026-01-05');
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
    const { redis, cache, queryRaw } = makeMocks();
    const today = new Date().toISOString().slice(0, 10);
    queryRaw.setStockRows([
      { ticker: 'SPY', date: day(today), close: D('500') },
    ]);

    await cache.getCloses([{ assetClass: 'STOCK', key: 'SPY', day: today }]);

    expect(redis.set).toHaveBeenCalledWith(
      `histpx:STOCK:SPY:${today}`,
      '500',
      60 * 60,
    );
  });

  it('resolves crypto misses from crypto_price_history by cryptoAssetId', async () => {
    const { redis, cache, queryRaw } = makeMocks();
    queryRaw.setCryptoRows([
      {
        cryptoAssetId: 'asset-btc',
        date: day('2026-01-02'),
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
    // No stock lookups → the stock query is never issued.
    expect(
      (queryRaw.mock.calls as unknown[][]).filter((c) =>
        queriedTable(c, 'stock_price_history'),
      ),
    ).toHaveLength(0);
    expect(redis.set).toHaveBeenCalledWith(
      'histpx:CRYPTO:asset-btc:2026-01-02',
      '60000',
      30 * 24 * 60 * 60,
    );
  });

  it('splits a mixed batch into one query per asset class', async () => {
    const { cache, queryRaw } = makeMocks();
    queryRaw.setStockRows([
      { ticker: 'SPY', date: day('2026-01-05'), close: D('470') },
    ]);
    queryRaw.setCryptoRows([
      {
        cryptoAssetId: 'asset-btc',
        date: day('2026-01-05'),
        priceUsd: D('60000'),
      },
    ]);

    const result = await cache.getCloses([
      { assetClass: 'STOCK', key: 'SPY', day: '2026-01-05' },
      { assetClass: 'CRYPTO', key: 'asset-btc', day: '2026-01-05' },
    ]);

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(
      result
        .get(
          historicalLookupKey({
            assetClass: 'STOCK',
            key: 'SPY',
            day: '2026-01-05',
          }),
        )
        ?.toString(),
    ).toBe('470');
    expect(
      result
        .get(
          historicalLookupKey({
            assetClass: 'CRYPTO',
            key: 'asset-btc',
            day: '2026-01-05',
          }),
        )
        ?.toString(),
    ).toBe('60000');
  });
});
