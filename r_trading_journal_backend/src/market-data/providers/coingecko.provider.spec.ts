import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { CoinGeckoProvider } from './coingecko.provider';
import { RedisService } from '../../redis/redis.service';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Direct coverage for `upsertMarketEntries` — the symbol-identity upsert
 * (DECISIONS.md ADR-23). It is the most intricate hand-written raw-SQL logic in
 * the provider (batch dedupe by symbol + rank-guard ON CONFLICT +
 * RETURNING-driven mapping writes), so it is covered directly rather than left
 * untested. The method is `private`; `UpsertableProvider` re-declares it public
 * so the spec can reach it (structurally compatible — no production change).
 *
 * Assertions read the tagged-template objects handed to `$queryRaw` /
 * `$executeRaw`. Each carries a `.values` array (the flattened interpolated bind
 * values), so we assert WHICH coin / id was sent without coupling to SQL text.
 */

interface UpsertableProvider {
  upsertMarketEntries(
    entries: CoinMarketEntryLike[],
    syncedAt: Date,
  ): Promise<void>;
}

interface CoinMarketEntryLike {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  last_updated: string | null;
}

function entry(
  overrides: Partial<CoinMarketEntryLike> &
    Pick<CoinMarketEntryLike, 'id' | 'symbol' | 'market_cap_rank'>,
): CoinMarketEntryLike {
  return {
    name: overrides.symbol,
    image: null,
    market_cap: 1_000,
    total_volume: 500,
    last_updated: null,
    ...overrides,
  };
}

/**
 * Flatten every interpolated bind value from a tagged-template call's args.
 * A `Prisma.Sql` carries a `.values` array; duck-type on it rather than
 * `instanceof` (the runtime class identity is unreliable under ts-jest).
 */
function boundValues(callArgs: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const arg of callArgs) {
    const values = (arg as { values?: unknown[] })?.values;
    if (Array.isArray(values)) out.push(...values);
  }
  return out;
}

/** Typed accessor for a jest mock's nth call args (avoids `any` from `.calls`). */
function callArgs(mock: jest.Mock, index: number): unknown[] {
  return (mock.mock.calls as unknown[][])[index];
}

describe('CoinGeckoProvider.upsertMarketEntries', () => {
  let provider: UpsertableProvider;
  let queryRaw: jest.Mock;
  let executeRaw: jest.Mock;

  const SYNCED_AT = new Date('2026-05-29T00:00:00.000Z');

  beforeEach(async () => {
    queryRaw = jest.fn();
    executeRaw = jest.fn().mockResolvedValue(0);

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        CoinGeckoProvider,
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: RedisService, useValue: { get: jest.fn(), set: jest.fn() } },
        {
          provide: PrismaService,
          useValue: { $queryRaw: queryRaw, $executeRaw: executeRaw },
        },
      ],
    }).compile();

    // CoinGeckoProvider exposes upsertMarketEntries as private; UpsertableProvider
    // re-declares it as public so the test can reach it for direct coverage
    // without widening the production surface. The structural type is compatible,
    // so no cast is needed.
    provider = moduleRef.get(CoinGeckoProvider);
  });

  it('no-ops on an empty entry list (zero DB calls)', async () => {
    await provider.upsertMarketEntries([], SYNCED_AT);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('dedupes same-symbol coins within a batch, keeping the best (lowest) rank', async () => {
    // Two BTC coins in one feed: the canonical (rank 1) and an impostor (rank 9000).
    queryRaw.mockResolvedValue([{ id: 'uuid-btc', symbol: 'BTC' }]);

    await provider.upsertMarketEntries(
      [
        entry({
          id: 'bitcoin',
          symbol: 'BTC',
          name: 'Bitcoin',
          market_cap_rank: 1,
        }),
        entry({
          id: 'fake-btc',
          symbol: 'BTC',
          name: 'Fake Bitcoin',
          market_cap_rank: 9000,
        }),
      ],
      SYNCED_AT,
    );

    // One asset-upsert round trip; the bound values include the winner, not the impostor.
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const assetVals = boundValues(callArgs(queryRaw, 0));
    expect(assetVals).toContain('Bitcoin');
    expect(assetVals).not.toContain('Fake Bitcoin');

    // The provider mapping is written for the winner's CoinGecko id only.
    const mappingInsertVals = boundValues(callArgs(executeRaw, 0));
    expect(mappingInsertVals).toContain('bitcoin');
    expect(mappingInsertVals).not.toContain('fake-btc');
  });

  it('writes a provider mapping for each symbol RETURNED by the guarded upsert', async () => {
    queryRaw.mockResolvedValue([
      { id: 'uuid-btc', symbol: 'BTC' },
      { id: 'uuid-eth', symbol: 'ETH' },
    ]);

    await provider.upsertMarketEntries(
      [
        entry({ id: 'bitcoin', symbol: 'BTC', market_cap_rank: 1 }),
        entry({ id: 'ethereum', symbol: 'ETH', market_cap_rank: 2 }),
      ],
      SYNCED_AT,
    );

    // executeRaw[0] = mapping INSERT, executeRaw[1] = stale-mapping DELETE.
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const mappingInsertVals = boundValues(callArgs(executeRaw, 0));
    // Canonical asset ids from RETURNING are bound into the mapping insert.
    expect(mappingInsertVals).toContain('uuid-btc');
    expect(mappingInsertVals).toContain('uuid-eth');
  });

  it('skips the mapping write entirely when the rank guard returns no rows', async () => {
    // Every incoming row was guard-blocked (a lower-rank impostor for a symbol
    // whose stored canonical is better) → RETURNING is empty → no mapping I/O.
    queryRaw.mockResolvedValue([]);

    await provider.upsertMarketEntries(
      [entry({ id: 'fake-btc', symbol: 'BTC', market_cap_rank: 9000 })],
      SYNCED_AT,
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('only maps symbols present in RETURNING when some are guard-skipped', async () => {
    // Both BTC and ETH attempted; only BTC won the guard (ETH impostor blocked).
    queryRaw.mockResolvedValue([{ id: 'uuid-btc', symbol: 'BTC' }]);

    await provider.upsertMarketEntries(
      [
        entry({ id: 'bitcoin', symbol: 'BTC', market_cap_rank: 1 }),
        entry({ id: 'fake-eth', symbol: 'ETH', market_cap_rank: 9000 }),
      ],
      SYNCED_AT,
    );

    const mappingInsertVals = boundValues(callArgs(executeRaw, 0));
    expect(mappingInsertVals).toContain('bitcoin');
    // ETH was not returned → its CoinGecko id must not be mapped onto any asset.
    expect(mappingInsertVals).not.toContain('fake-eth');
  });
});

/**
 * getBatchPrices maps the CoinGecko response (keyed by provider coin id) to the
 * internal cryptoAssetId, carrying both the USD price and the trailing-24h
 * percent change. The 24h change must be null (never 0) when the provider
 * omits it — never-0 rule (CLAUDE.md convention #14).
 */
describe('CoinGeckoProvider.getBatchPrices', () => {
  let provider: CoinGeckoProvider;

  beforeEach(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        CoinGeckoProvider,
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: RedisService, useValue: { get: jest.fn(), set: jest.fn() } },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    provider = moduleRef.get(CoinGeckoProvider);
  });

  afterEach(() => jest.restoreAllMocks());

  function mockSimplePrice(body: unknown) {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    } as Response);
  }

  it('maps price + 24h percent change to the internal cryptoAssetId', async () => {
    mockSimplePrice({ bitcoin: { usd: 95000, usd_24h_change: 2.53 } });

    const result = await provider.getBatchPrices([
      { cryptoAssetId: 'crypto-btc', providerAssetId: 'bitcoin' },
    ]);

    expect(result).toEqual({
      'crypto-btc': { price: 95000, change24h: 2.53 },
    });
  });

  it('returns change24h null (not 0) when usd_24h_change is omitted', async () => {
    mockSimplePrice({ bitcoin: { usd: 95000 } });

    const result = await provider.getBatchPrices([
      { cryptoAssetId: 'crypto-btc', providerAssetId: 'bitcoin' },
    ]);

    expect(result).toEqual({
      'crypto-btc': { price: 95000, change24h: null },
    });
  });

  it('preserves a genuine 0 24h change as 0, distinct from unavailable', async () => {
    mockSimplePrice({ bitcoin: { usd: 95000, usd_24h_change: 0 } });

    const result = await provider.getBatchPrices([
      { cryptoAssetId: 'crypto-btc', providerAssetId: 'bitcoin' },
    ]);

    expect(result).toEqual({
      'crypto-btc': { price: 95000, change24h: 0 },
    });
  });
});
