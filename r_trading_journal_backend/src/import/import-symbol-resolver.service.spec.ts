import { ServiceUnavailableException } from '@nestjs/common';
import { ImportPositionMatching } from '@prisma/client';
import {
  ImportSymbolResolver,
  symbolGroupKey,
  type SymbolGroupInput,
} from './import-symbol-resolver.service';
import { StockIdentityResolver } from '../market-data/stock-identity.resolver';
import { ImportResolutionError } from './import.constants';

type StockAssetDelegate = { findMany: jest.Mock };
type CryptoAssetDelegate = { findUnique: jest.Mock };
type PositionDelegate = { findFirst: jest.Mock };

function makeResolver() {
  const stockAsset: StockAssetDelegate = { findMany: jest.fn() };
  const cryptoAsset: CryptoAssetDelegate = { findUnique: jest.fn() };
  const position: PositionDelegate = { findFirst: jest.fn() };
  const prisma = {
    stockAsset,
    cryptoAsset,
    position,
  } as unknown as ConstructorParameters<typeof ImportSymbolResolver>[0];

  const searchStockSymbols = jest.fn();
  const marketData = {
    searchStockSymbols,
  } as unknown as ConstructorParameters<typeof StockIdentityResolver>[1];

  const stockIdentityResolver = new StockIdentityResolver(
    prisma as unknown as ConstructorParameters<typeof StockIdentityResolver>[0],
    marketData,
  );

  const isLivePriceable = jest.fn().mockResolvedValue(true);
  const cryptoLivePrices = {
    isLivePriceable,
  } as unknown as ConstructorParameters<typeof ImportSymbolResolver>[2];

  const resolver = new ImportSymbolResolver(
    prisma,
    stockIdentityResolver,
    cryptoLivePrices,
  );
  return {
    resolver,
    stockAsset,
    cryptoAsset,
    position,
    searchStockSymbols,
    isLivePriceable,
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
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NASDAQ',
          currency: 'USD',
        },
      },
    ]);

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
    h.stockAsset.findMany.mockResolvedValue([]);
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

  it('uses the priority lane with a remaining-budget deadline when one is given', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([]);
    h.searchStockSymbols.mockResolvedValue({
      matches: [
        {
          canonicalSymbol: 'AAPL',
          displaySymbol: 'AAPL',
          exchange: {
            id: 'ex-us',
            exchangeCode: 'US',
            name: 'NASDAQ',
            currency: 'USD',
          },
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
    expect(call[1].lane).toBe('priority');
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
    expect(h.stockAsset.findMany).not.toHaveBeenCalled();
  });

  it('falls back to the provider when the master row has no exchangeId', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([
      { canonicalSymbol: 'AAPL', exchangeId: null, exchange: null },
    ]);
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
    h.stockAsset.findMany.mockResolvedValue([]);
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
    h.stockAsset.findMany.mockResolvedValue([]);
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
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NASDAQ',
          currency: 'USD',
        },
      },
    ]);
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
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NASDAQ',
          currency: 'USD',
        },
      },
    ]);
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

  it('resolves a suffix-less symbol by currency from the local master (2800 + HKD → 2800.HK)', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: '2800.HK',
        exchangeId: 'ex-hk',
        exchange: {
          id: 'ex-hk',
          exchangeCode: 'HK',
          name: 'HKEX',
          currency: 'HKD',
        },
      },
    ]);

    const map = await h.resolver.resolve(
      'pf-1',
      [{ symbol: '2800', assetType: 'STOCK', currency: 'HKD', rowCount: 1 }],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('2800', 'STOCK', 'HKD'));

    // The suffix-less input resolved to the suffixed asset, no provider call.
    expect(h.searchStockSymbols).not.toHaveBeenCalled();
    expect(entry).toMatchObject({
      action: 'CREATE',
      canonicalSymbol: '2800.HK',
      exchangeId: 'ex-hk',
    });
    expect(entry?.error).toBeUndefined();
  });

  it('flags STOCK_CURRENCY_MISMATCH when the symbol exists only in another currency', async () => {
    const h = makeResolver();
    // Local master + provider both know AAPL only as a USD listing.
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'AAPL',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NASDAQ',
          currency: 'USD',
        },
      },
    ]);
    h.searchStockSymbols.mockResolvedValue({
      matches: [
        {
          canonicalSymbol: 'AAPL',
          displaySymbol: 'AAPL',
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
      [{ symbol: 'AAPL', assetType: 'STOCK', currency: 'HKD', rowCount: 1 }],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('AAPL', 'STOCK', 'HKD'));

    expect(entry?.action).toBeNull();
    expect(entry?.error).toBe(ImportResolutionError.STOCK_CURRENCY_MISMATCH);
    expect(entry?.actualCurrency).toBe('USD');
  });

  it('resolves a brand-new suffix-less symbol via the search, filtered by currency', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([]);
    h.searchStockSymbols.mockResolvedValue({
      matches: [
        {
          canonicalSymbol: '2800.HK',
          displaySymbol: '2800',
          exchange: {
            id: 'ex-hk',
            exchangeCode: 'HK',
            name: 'HKEX',
            currency: 'HKD',
          },
        },
      ],
    });

    const map = await h.resolver.resolve(
      'pf-1',
      [{ symbol: '2800', assetType: 'STOCK', currency: 'HKD', rowCount: 1 }],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('2800', 'STOCK', 'HKD'));
    expect(entry).toMatchObject({
      action: 'CREATE',
      canonicalSymbol: '2800.HK',
      exchangeId: 'ex-hk',
    });
    expect(entry?.error).toBeUndefined();
  });

  it('ignores a wrong-currency local hit and resolves via the search to the matching currency', async () => {
    const h = makeResolver();
    // Local master knows SAP only as a USD listing; the row wants the EUR one.
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'SAP',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NYSE',
          currency: 'USD',
        },
      },
    ]);
    h.searchStockSymbols.mockResolvedValue({
      matches: [
        {
          canonicalSymbol: 'SAP.DE',
          displaySymbol: 'SAP',
          exchange: {
            id: 'ex-de',
            exchangeCode: 'DE',
            name: 'XETRA',
            currency: 'EUR',
          },
        },
      ],
    });

    const map = await h.resolver.resolve(
      'pf-1',
      [{ symbol: 'SAP', assetType: 'STOCK', currency: 'EUR', rowCount: 1 }],
      ImportPositionMatching.CREATE_NEW,
    );
    const entry = map.get(symbolGroupKey('SAP', 'STOCK', 'EUR'));

    // The local USD hit is ignored; the EUR listing from the search wins.
    expect(h.searchStockSymbols).toHaveBeenCalled();
    expect(entry).toMatchObject({
      action: 'CREATE',
      canonicalSymbol: 'SAP.DE',
      exchangeId: 'ex-de',
    });
    expect(entry?.error).toBeUndefined();
  });
});

describe('ImportSymbolResolver — CRYPTO', () => {
  it('resolves a known, priceable crypto asset', async () => {
    const h = makeResolver();
    h.cryptoAsset.findUnique.mockResolvedValue({ id: 'ca-btc' });
    h.isLivePriceable.mockResolvedValue(true);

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

  it('flags CRYPTO_ASSET_NOT_PRICEABLE when no live provider has a mapping', async () => {
    const h = makeResolver();
    h.cryptoAsset.findUnique.mockResolvedValue({ id: 'ca-btc' });
    h.isLivePriceable.mockResolvedValue(false);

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
