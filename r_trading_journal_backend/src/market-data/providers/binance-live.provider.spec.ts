import { BinanceLivePriceProvider } from './binance-live.provider';

type FetchMock = jest.MockedFunction<typeof fetch>;

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** The `symbol` query param of a fetch call's URL (the provider always
 * passes a string URL). */
function pairOf(input: RequestInfo | URL): string {
  return new URL(input as string).searchParams.get('symbol') ?? '';
}

describe('BinanceLivePriceProvider', () => {
  let provider: BinanceLivePriceProvider;
  let fetchMock: FetchMock;

  beforeEach(() => {
    provider = new BinanceLivePriceProvider();
    fetchMock = jest.fn() as FetchMock;
    global.fetch = fetchMock;
  });

  describe('deriveProviderAssetId — symbol-derived USDT pair (backfill §3.4 mirror)', () => {
    it('derives the upper-cased USDT pair', () => {
      expect(provider.deriveProviderAssetId('btc')).toBe('BTCUSDT');
      expect(provider.deriveProviderAssetId('ETH')).toBe('ETHUSDT');
    });

    it('returns null for a blank symbol instead of a malformed pair', () => {
      expect(provider.deriveProviderAssetId('')).toBeNull();
      expect(provider.deriveProviderAssetId('   ')).toBeNull();
    });
  });

  describe('getBatchPrices — per-pair requests', () => {
    it('returns empty without fetching for an empty batch', async () => {
      await expect(provider.getBatchPrices([])).resolves.toEqual({});
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fetches one request per pair and parses the decimal strings to numbers', async () => {
      fetchMock.mockImplementation((input) => {
        const pair = pairOf(input);
        return Promise.resolve(
          pair === 'BTCUSDT'
            ? jsonResponse(200, {
                symbol: 'BTCUSDT',
                lastPrice: '60000.12',
                priceChangePercent: '1.234',
              })
            : jsonResponse(200, {
                symbol: 'ETHUSDT',
                lastPrice: '3000.50',
                priceChangePercent: '-0.500',
              }),
        );
      });

      const prices = await provider.getBatchPrices([
        { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
        { cryptoAssetId: 'eth-id', providerAssetId: 'ETHUSDT' },
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls.map((c) => pairOf(c[0]))).toEqual(
        expect.arrayContaining(['BTCUSDT', 'ETHUSDT']),
      );
      expect(prices).toEqual({
        'btc-id': { price: 60000.12, change24h: 1.234 },
        'eth-id': { price: 3000.5, change24h: -0.5 },
      });
    });

    it('omits an unlisted pair (4xx) without failing the rest of the batch', async () => {
      fetchMock.mockImplementation((input) => {
        const pair = pairOf(input);
        return Promise.resolve(
          pair === 'NOPEUSDT'
            ? jsonResponse(400, { code: -1121, msg: 'Invalid symbol.' })
            : jsonResponse(200, {
                symbol: 'BTCUSDT',
                lastPrice: '60000',
                priceChangePercent: '1.2',
              }),
        );
      });

      const prices = await provider.getBatchPrices([
        { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
        { cryptoAssetId: 'nope-id', providerAssetId: 'NOPEUSDT' },
      ]);

      expect(prices).toEqual({
        'btc-id': { price: 60000, change24h: 1.2 },
      });
    });

    it('omits an unusable lastPrice and never fabricates a 0 change', async () => {
      fetchMock.mockImplementation((input) => {
        const pair = pairOf(input);
        return Promise.resolve(
          pair === 'BADUSDT'
            ? jsonResponse(200, { symbol: 'BADUSDT', lastPrice: 'garbage' })
            : jsonResponse(200, { symbol: 'BTCUSDT', lastPrice: '60000' }),
        );
      });

      const prices = await provider.getBatchPrices([
        { cryptoAssetId: 'bad-id', providerAssetId: 'BADUSDT' },
        { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
      ]);

      // BAD omitted entirely; BTC has no change field → null, not 0.
      expect(prices).toEqual({
        'btc-id': { price: 60000, change24h: null },
      });
    });

    it('serves a partial result when only some requests hard-fail', async () => {
      fetchMock.mockImplementation((input) => {
        const pair = pairOf(input);
        if (pair === 'DOWNUSDT') {
          return Promise.resolve(jsonResponse(503, {}));
        }
        return Promise.resolve(
          jsonResponse(200, {
            symbol: 'BTCUSDT',
            lastPrice: '60000',
            priceChangePercent: '1.2',
          }),
        );
      });

      const prices = await provider.getBatchPrices([
        { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
        { cryptoAssetId: 'down-id', providerAssetId: 'DOWNUSDT' },
      ]);

      expect(prices).toEqual({
        'btc-id': { price: 60000, change24h: 1.2 },
      });
    });

    it('treats a rate limit (429) as a hard failure, never as "not listed"', async () => {
      // 429/418 must surface as provider-down (throw → router failedProviders
      // → prime cooldown), NOT be swallowed like an unlisted pair's 400.
      fetchMock.mockResolvedValue(jsonResponse(429, {}));

      await expect(
        provider.getBatchPrices([
          { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
        ]),
      ).rejects.toThrow('Binance live fetch failed wholesale');
    });

    it('throws when every request hard-fails (provider down)', async () => {
      fetchMock.mockRejectedValue(new Error('network down'));

      await expect(
        provider.getBatchPrices([
          { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
          { cryptoAssetId: 'eth-id', providerAssetId: 'ETHUSDT' },
        ]),
      ).rejects.toThrow('Binance live fetch failed wholesale');
    });
  });
});
