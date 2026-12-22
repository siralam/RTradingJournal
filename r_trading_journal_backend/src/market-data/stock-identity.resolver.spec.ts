import { StockIdentityResolver } from './stock-identity.resolver';

function makeResolver() {
  const stockAsset = { findMany: jest.fn() };
  const prisma = { stockAsset } as unknown as ConstructorParameters<
    typeof StockIdentityResolver
  >[0];
  const searchStockSymbols = jest.fn();
  const marketData = {
    searchStockSymbols,
  } as unknown as ConstructorParameters<typeof StockIdentityResolver>[1];
  const resolver = new StockIdentityResolver(prisma, marketData);
  return { resolver, stockAsset, searchStockSymbols };
}

describe('StockIdentityResolver', () => {
  it('normalizes zero-padded numeric tickers before local lookup', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: '700.HK',
        exchangeId: 'ex-hk',
        exchange: {
          id: 'ex-hk',
          exchangeCode: 'HK',
          name: 'HKEX',
          currency: 'HKD',
        },
      },
    ]);

    const result = await h.resolver.resolveStockIdentity('0700.HK', 'HKD', {
      exchangeCodeHint: 'HK',
    });

    expect(h.stockAsset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { canonicalSymbol: '700.HK' },
            { canonicalSymbol: { startsWith: '700.HK.' } },
          ],
        },
      }),
    );
    expect(h.searchStockSymbols).not.toHaveBeenCalled();
    expect(result).toEqual({
      kind: 'match',
      canonicalSymbol: '700.HK',
      exchangeId: 'ex-hk',
      exchangeName: 'HKEX',
    });
  });

  it('uses stored exchangeCode (not symbol suffix) so dotted US class shares break ties accurately', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: 'MKC.V',
        exchangeId: 'ex-v',
        exchange: {
          id: 'ex-v',
          exchangeCode: 'V',
          name: 'TSX Venture',
          currency: 'USD',
        },
      },
      {
        canonicalSymbol: 'BRK.B',
        exchangeId: 'ex-us',
        exchange: {
          id: 'ex-us',
          exchangeCode: 'US',
          name: 'NYSE',
          currency: 'USD',
        },
      },
    ]);

    const result = await h.resolver.resolveStockIdentity('BRK.B', 'USD', {
      exchangeCodeHint: 'US',
    });

    expect(result).toEqual({
      kind: 'match',
      canonicalSymbol: 'BRK.B',
      exchangeId: 'ex-us',
      exchangeName: 'NYSE',
    });
  });

  it('uses exchangeCodeHint to break ties between same-currency candidates', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([
      {
        canonicalSymbol: '1329.OS',
        exchangeId: 'ex-os',
        exchange: {
          id: 'ex-os',
          exchangeCode: 'OS',
          name: 'Osaka',
          currency: 'JPY',
        },
      },
      {
        canonicalSymbol: '1329.T',
        exchangeId: 'ex-t',
        exchange: {
          id: 'ex-t',
          exchangeCode: 'T',
          name: 'Tokyo Stock Exchange',
          currency: 'JPY',
        },
      },
    ]);

    const result = await h.resolver.resolveStockIdentity('1329', 'JPY', {
      exchangeCodeHint: 'T',
    });

    expect(result).toEqual({
      kind: 'match',
      canonicalSymbol: '1329.T',
      exchangeId: 'ex-t',
      exchangeName: 'Tokyo Stock Exchange',
    });
  });

  it('queries provider with hinted exchange suffix when suffix-less non-US ticker misses locally', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([]);
    h.searchStockSymbols.mockResolvedValue({
      query: 'VOD.L',
      matches: [
        {
          canonicalSymbol: 'VOD.L',
          displaySymbol: 'VOD.L',
          exchange: {
            id: 'ex-l',
            exchangeCode: 'L',
            name: 'London Stock Exchange',
            currency: 'GBP',
          },
        },
      ],
    });

    const result = await h.resolver.resolveStockIdentity('VOD', 'GBP', {
      exchangeCodeHint: 'L',
    });

    expect(h.searchStockSymbols).toHaveBeenCalledWith('VOD.L', {
      lane: 'live',
    });
    expect(result).toEqual({
      kind: 'match',
      canonicalSymbol: 'VOD.L',
      exchangeId: 'ex-l',
      exchangeName: 'London Stock Exchange',
    });
  });

  it('keeps US search query un-suffixed when exchangeCodeHint is US', async () => {
    const h = makeResolver();
    h.stockAsset.findMany.mockResolvedValue([]);
    h.searchStockSymbols.mockResolvedValue({
      query: 'MSFT',
      matches: [
        {
          canonicalSymbol: 'MSFT',
          displaySymbol: 'MSFT',
          exchange: {
            id: 'ex-us',
            exchangeCode: 'US',
            name: 'NASDAQ',
            currency: 'USD',
          },
        },
      ],
    });

    const result = await h.resolver.resolveStockIdentity('MSFT', 'USD', {
      exchangeCodeHint: 'US',
    });

    expect(h.searchStockSymbols).toHaveBeenCalledWith('MSFT', { lane: 'live' });
    expect(result).toEqual({
      kind: 'match',
      canonicalSymbol: 'MSFT',
      exchangeId: 'ex-us',
      exchangeName: 'NASDAQ',
    });
  });
});
