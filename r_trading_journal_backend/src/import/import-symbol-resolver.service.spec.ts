import { ServiceUnavailableException } from '@nestjs/common';
import { ImportPositionMatching } from '@prisma/client';
import {
  ImportSymbolResolver,
  symbolGroupKey,
  type SymbolGroupInput,
} from './import-symbol-resolver.service';
import { ImportResolutionError } from './import.constants';

type StockAssetDelegate = { findUnique: jest.Mock };
type CryptoAssetDelegate = { findUnique: jest.Mock };
type MappingDelegate = { findFirst: jest.Mock };
type PositionDelegate = { findFirst: jest.Mock };

function makeResolver() {
  const stockAsset: StockAssetDelegate = { findUnique: jest.fn() };
  const cryptoAsset: CryptoAssetDelegate = { findUnique: jest.fn() };
  const cryptoProviderMapping: MappingDelegate = { findFirst: jest.fn() };
  const position: PositionDelegate = { findFirst: jest.fn() };
  const prisma = {
    stockAsset,
    cryptoAsset,
    cryptoProviderMapping,
    position,
  } as unknown as ConstructorParameters<typeof ImportSymbolResolver>[0];

  const searchStockSymbols = jest.fn();
  const marketData = {
    searchStockSymbols,
  } as unknown as ConstructorParameters<typeof ImportSymbolResolver>[1];

  const resolver = new ImportSymbolResolver(prisma, marketData);
  return {
    resolver,
    stockAsset,
    cryptoAsset,
    cryptoProviderMapping,
    position,
    searchStockSymbols,
  };
}

const STOCK_GROUP: SymbolGroupInput = {
  symbol: 'AAPL',
  assetType: 'STOCK',
  currency: 'USD',
  rowCount: 2,
};

const CRYPTO_GROUP: SymbolGroupInput = {
  symbol: 'BTC',
  assetType: 'CRYPTO',
  currency: 'USD',
  rowCount: 1,
};

describe('ImportSymbolResolver — STOCK', () => {
  it('resolves from the StockAsset master without hitting the provider', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue({
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchange: { name: 'NASDAQ' },
    });

    const map = await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('AAPL', 'STOCK', 'USD'));

    expect(h.searchStockSymbols).not.toHaveBeenCalled();
    expect(entry).toMatchObject({
      action: 'CREATE',
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchangeName: 'NASDAQ',
    });
    expect(entry?.error).toBeUndefined();
  });

  it('falls back to the provider search when the master is absent', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue(null);
    h.searchStockSymbols.mockResolvedValue({
      query: 'AAPL',
      matches: [
        {
          canonicalSymbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          exchange: {
            id: 'ex-us',
            exchangeCode: 'US',
            name: 'NASDAQ',
            currency: 'USD',
          },
        },
      ],
    });

    const map = await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('AAPL', 'STOCK', 'USD'));
    // No deadline passed → the default non-blocking live lane.
    expect(h.searchStockSymbols).toHaveBeenCalledWith('AAPL', { lane: 'live' });
    expect(entry).toMatchObject({ action: 'CREATE', canonicalSymbol: 'AAPL' });
  });

  it('uses the background lane with a remaining-budget deadline when one is given', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue(null);
    h.searchStockSymbols.mockResolvedValue({
      matches: [
        {
          canonicalSymbol: 'AAPL',
          displaySymbol: 'AAPL',
          exchange: { id: 'ex-us', name: 'NASDAQ' },
        },
      ],
    });
    h.position.findFirst.mockResolvedValue(null);

    const deadline = Date.now() + 60_000;
    await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.MERGE,
      {
        stockSearchDeadline: deadline,
      },
    );

    const call = h.searchStockSymbols.mock.calls[0] as [
      string,
      { lane: string; deadlineMs: number },
    ];
    expect(call[0]).toBe('AAPL');
    expect(call[1].lane).toBe('background');
    // Remaining budget — bounded by the deadline, allowing for tick latency.
    expect(call[1].deadlineMs).toBeGreaterThan(0);
    expect(call[1].deadlineMs).toBeLessThanOrEqual(60_000);
  });

  it('aborts the whole resolve when beforeEachGroup throws (session discarded)', async () => {
    const h = makeResolver();
    const aborted = new Error('discarded');
    await expect(
      h.resolver.resolve('pf-1', [STOCK_GROUP], ImportPositionMatching.MERGE, {
        beforeEachGroup: () => {
          throw aborted;
        },
      }),
    ).rejects.toBe(aborted);
    // The abort fires before any provider work.
    expect(h.searchStockSymbols).not.toHaveBeenCalled();
    expect(h.stockAsset.findUnique).not.toHaveBeenCalled();
  });

  it('falls back to the provider when the master row has no exchangeId', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue({
      canonicalSymbol: 'AAPL',
      exchangeId: null,
      exchange: null,
    });
    h.searchStockSymbols.mockResolvedValue({
      query: 'AAPL',
      matches: [
        {
          canonicalSymbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          exchange: {
            id: 'ex-us',
            exchangeCode: 'US',
            name: 'NASDAQ',
            currency: 'USD',
          },
        },
      ],
    });

    await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    expect(h.searchStockSymbols).toHaveBeenCalled();
  });

  it('flags INVALID_STOCK_SYMBOL when the provider has no exact match', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue(null);
    h.searchStockSymbols.mockResolvedValue({
      query: 'AAPL',
      matches: [
        {
          canonicalSymbol: 'AAPLX',
          displaySymbol: 'AAPLX',
          description: 'OTHER',
          exchange: {
            id: 'ex-us',
            exchangeCode: 'US',
            name: 'NASDAQ',
            currency: 'USD',
          },
        },
      ],
    });

    const map = await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('AAPL', 'STOCK', 'USD'));
    expect(entry?.action).toBeNull();
    expect(entry?.error).toBe(ImportResolutionError.INVALID_STOCK_SYMBOL);
  });

  it('propagates a provider rate-limit (no swallowing)', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue(null);
    h.searchStockSymbols.mockRejectedValue(
      new ServiceUnavailableException({ errorCode: 'FINNHUB_RATE_LIMITED' }),
    );

    await expect(
      h.resolver.resolve(
        'pf-1',
        [STOCK_GROUP],
        ImportPositionMatching.CREATE_NEW,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns MERGE with the newest matching position when matching=MERGE', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue({
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchange: { name: 'NASDAQ' },
    });
    h.position.findFirst.mockResolvedValue({ id: 'pos-9' });

    const map = await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.MERGE,
    );
    const entry = map.get(symbolGroupKey('AAPL', 'STOCK', 'USD'));
    expect(entry).toMatchObject({ action: 'MERGE', positionId: 'pos-9' });

    // Merge query is currency- + identity-scoped, newest first with NULLS LAST.
    const calls = h.position.findFirst.mock.calls as [
      { where: Record<string, unknown>; orderBy: unknown },
    ][];
    const args = calls[0][0];
    expect(args.where).toMatchObject({
      portfolioId: 'pf-1',
      deletedAt: null,
      currency: 'USD',
    });
    expect(args.orderBy).toEqual([
      { lastTransactionDate: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
    ]);
  });

  it('falls back to CREATE under MERGE when no position matches', async () => {
    const h = makeResolver();
    h.stockAsset.findUnique.mockResolvedValue({
      canonicalSymbol: 'AAPL',
      exchangeId: 'ex-us',
      exchange: { name: 'NASDAQ' },
    });
    h.position.findFirst.mockResolvedValue(null);

    const map = await h.resolver.resolve(
      'pf-1',
      [STOCK_GROUP],
      ImportPositionMatching.MERGE,
    );
    expect(map.get(symbolGroupKey('AAPL', 'STOCK', 'USD'))?.action).toBe(
      'CREATE',
    );
  });
});

describe('ImportSymbolResolver — CRYPTO', () => {
  it('resolves a known, priceable crypto asset', async () => {
    const h = makeResolver();
    h.cryptoAsset.findUnique.mockResolvedValue({ id: 'ca-btc' });
    h.cryptoProviderMapping.findFirst.mockResolvedValue({ id: 'map-1' });

    const map = await h.resolver.resolve(
      'pf-1',
      [CRYPTO_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('BTC', 'CRYPTO', 'USD'));
    expect(entry).toMatchObject({ action: 'CREATE', cryptoAssetId: 'ca-btc' });
  });

  it('flags UNKNOWN_CRYPTO_SYMBOL for an unknown asset', async () => {
    const h = makeResolver();
    h.cryptoAsset.findUnique.mockResolvedValue(null);

    const map = await h.resolver.resolve(
      'pf-1',
      [CRYPTO_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    expect(map.get(symbolGroupKey('BTC', 'CRYPTO', 'USD'))?.error).toBe(
      ImportResolutionError.UNKNOWN_CRYPTO_SYMBOL,
    );
  });

  it('flags CRYPTO_ASSET_NOT_PRICEABLE when no CoinGecko mapping exists', async () => {
    const h = makeResolver();
    h.cryptoAsset.findUnique.mockResolvedValue({ id: 'ca-btc' });
    h.cryptoProviderMapping.findFirst.mockResolvedValue(null);

    const map = await h.resolver.resolve(
      'pf-1',
      [CRYPTO_GROUP],
      ImportPositionMatching.CREATE_NEW,
    );
    expect(map.get(symbolGroupKey('BTC', 'CRYPTO', 'USD'))?.error).toBe(
      ImportResolutionError.CRYPTO_ASSET_NOT_PRICEABLE,
    );
  });
});
