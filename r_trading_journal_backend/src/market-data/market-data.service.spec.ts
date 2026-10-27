import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InvalidStockSymbolError } from './errors/invalid-stock-symbol.error';
import { MarketDataService } from './market-data.service';
import { FX_REFRESH_INTERVAL_MS } from './fx-refresh.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';
import { PrismaService } from '../prisma/prisma.service';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';
import { StockRefreshService } from './stock-refresh.service';
import { CryptoRefreshService } from './crypto-refresh.service';

/**
 * Live-price negative-cache markers, keyed by full Redis key → the epoch-ms
 * instant the ticker FIRST failed. A SEPARATE keyspace from prices: modelling
 * it separately keeps the price mocks' call sequences meaning what they say.
 */
const missMarkers = new Map<string, string>();

/** A marker old enough to count as chronic (threshold is 5 min). */
const chronicSince = () => String(Date.now() - 30 * 60 * 1000);
/** A marker from a first failure moments ago — NOT yet chronic. */
const justFailedSince = () => String(Date.now() - 1_000);

// Declared standalone so `mget` can delegate to it without the object
// referencing itself during type inference.
const redisGet = jest.fn<Promise<string | null>, [string]>();

const mockRedis = {
  get: redisGet,
  // Batched read, used by the live-price hot path. Price keys delegate to the
  // same `get` mock so every existing per-key expectation keeps working; miss
  // markers resolve from their own set.
  mget: jest.fn(
    (keys: string[]): Promise<(string | null)[]> =>
      Promise.all(
        keys.map((k) =>
          k.startsWith('price_miss:')
            ? Promise.resolve(missMarkers.get(k) ?? null)
            : redisGet(k),
        ),
      ),
  ),
  set: jest.fn(),
  hasKeyMatching: jest.fn().mockResolvedValue(false),
  setMany: jest.fn().mockResolvedValue(undefined),
  isAvailable: true,
};

const mockFinnhub = {
  isConfigured: true,
  getQuote: jest.fn(),
  getSymbolInfo: jest.fn(),
  searchSymbols: jest.fn(),
  listStockExchanges: jest.fn(),
};

const mockCoingecko = {
  getPrice: jest.fn(),
  getBatchPrices: jest.fn(),
  getCryptoAssetList: jest.fn(),
};

const mockPrisma = {
  exchange: {
    findMany: jest.fn(),
  },
  fxRate: {
    findMany: jest.fn().mockResolvedValue([]),
  },
  stockAsset: {
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    findMany: jest.fn().mockResolvedValue([]),
  },
};

// A taken rate-limit slot. `jest.clearAllMocks()` resets its `release` calls.
const SLOT = { release: jest.fn(), cancel: jest.fn() };

const mockRateLimiter = {
  tryConsume: jest.fn(),
  acquire: jest.fn(),
};

const mockStockRefresh = {
  primeCacheIfMissing: jest.fn().mockResolvedValue('CACHED'),
  fetchQuoteOnDemand: jest.fn(),
};

const mockCryptoRefresh = {
  primeCacheForAssets: jest.fn().mockResolvedValue(undefined),
  fetchQuoteOnDemand: jest.fn(),
};

/** A stock record as `StockRefreshService.fetchQuoteOnDemand` returns it. */
function makeStockRecord(price: number, listing = 'AAPL') {
  return {
    ticker: listing,
    listing,
    assetType: 'STOCK' as const,
    price,
    open: 184,
    high: 186,
    low: 183,
    volume: null,
    previousClose: 184.5,
    change: 1,
    changePercent: 0.54,
    latestTradingDay: null,
    updatedAt: new Date().toISOString(),
    providerAsOf: null,
  };
}

/** A cached record fetched `ageSeconds` ago. */
function agedEntry(
  price: number,
  assetType: 'STOCK' | 'CRYPTO',
  ticker: string,
  ageSeconds: number,
) {
  return JSON.stringify({
    ticker,
    assetType,
    price,
    updatedAt: new Date(Date.now() - ageSeconds * 1000).toISOString(),
  });
}

async function expectHttpErrorCode(
  action: () => Promise<unknown>,
  status: number,
  errorCode: string,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    expect(error.getStatus()).toBe(status);
    expect((error.getResponse() as { errorCode?: string }).errorCode).toBe(
      errorCode,
    );
    return;
  }
  throw new Error('Expected an HttpException');
}

function makeCachedEntry(
  price: number,
  assetType = 'STOCK',
  ticker = 'AAPL',
  changePercent?: number,
  change?: number,
) {
  return JSON.stringify({
    ticker,
    assetType,
    price,
    ...(changePercent !== undefined ? { changePercent } : {}),
    ...(change !== undefined ? { change } : {}),
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Wrap a `{ key: price }` map into the PriceDetail shape that
 * getBatchPriceDetails returns (change / changePercent default to null when
 * the cached entry carried none).
 */
function rawMap(
  prices: Record<string, number>,
): Record<
  string,
  { price: number; change: number | null; changePercent: number | null }
> {
  const out: Record<
    string,
    { price: number; change: number | null; changePercent: number | null }
  > = {};
  for (const [key, price] of Object.entries(prices)) {
    out[key] = { price, change: null, changePercent: null };
  }
  return out;
}

async function expectBadRequestErrorCode(
  action: () => Promise<unknown>,
  errorCode: string,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const response = error.getResponse() as { errorCode?: string };
    expect(response.errorCode).toBe(errorCode);
    return;
  }

  throw new Error('Expected BadRequestException');
}

describe('MarketDataService', () => {
  let service: MarketDataService;

  beforeEach(async () => {
    jest.clearAllMocks();
    missMarkers.clear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MarketDataService,
        { provide: RedisService, useValue: mockRedis },
        { provide: FinnhubProvider, useValue: mockFinnhub },
        { provide: CoinGeckoProvider, useValue: mockCoingecko },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: FinnhubRateLimiterService, useValue: mockRateLimiter },
        { provide: StockRefreshService, useValue: mockStockRefresh },
        { provide: CryptoRefreshService, useValue: mockCryptoRefresh },
      ],
    }).compile();

    service = module.get<MarketDataService>(MarketDataService);
  });

  describe('getTickerData — CRYPTO', () => {
    it('throws MISSING_CRYPTO_ASSET_ID for ambiguous ticker-only crypto lookups', async () => {
      await expect(service.getTickerData('CRYPTO', 'BTC')).rejects.toThrow(
        BadRequestException,
      );
      expect(mockRedis.get).not.toHaveBeenCalled();
    });

    it('reads crypto ticker data from the cryptoAssetId Redis key', async () => {
      mockRedis.get.mockResolvedValueOnce(
        makeCachedEntry(95000, 'CRYPTO', 'BTC'),
      );

      const result = await service.getTickerData('CRYPTO', 'BTC', 'crypto-btc');

      expect(mockRedis.get).toHaveBeenCalledWith('price:CRYPTO:crypto-btc');
      expect(result).toMatchObject({
        ticker: 'BTC',
        assetType: 'CRYPTO',
        price: '95000',
      });
    });

    it('surfaces the cached trailing-24h changePercent as a decimal-string fraction', async () => {
      mockRedis.get.mockResolvedValueOnce(
        makeCachedEntry(95000, 'CRYPTO', 'BTC', 2.53),
      );

      const result = await service.getTickerData('CRYPTO', 'BTC', 'crypto-btc');

      // 2.53% provider figure → fraction "0.0253" on the wire.
      expect(result).toMatchObject({ changePercent: '0.0253' });
    });

    it('returns null changePercent for crypto when the provider omitted it', async () => {
      mockRedis.get.mockResolvedValueOnce(
        makeCachedEntry(95000, 'CRYPTO', 'BTC'),
      );

      const result = await service.getTickerData('CRYPTO', 'BTC', 'crypto-btc');

      expect((result as { changePercent: string | null }).changePercent).toBe(
        null,
      );
    });
  });

  // ─── getStockTickerData ──────────────────────────────────────────────────────

  describe('getStockTickerData (cached egress)', () => {
    it('returns decimal-string price and null (not 0/"") for fields absent from the cache', async () => {
      // The cache producer no longer writes volume / latestTradingDay, so they
      // must surface as null, not the old fabricated 0 / '' (never-0 rule).
      mockRedis.get.mockResolvedValueOnce(
        makeCachedEntry(185.5, 'STOCK', 'AAPL', 0.95, 1.75),
      );

      const result = await service.getStockTickerData('AAPL');

      expect(result).toMatchObject({
        ticker: 'AAPL',
        assetType: 'STOCK',
        price: '185.5',
        volume: null,
        latestTradingDay: null,
        change: '1.75',
        changePercent: '0.0095',
      });
    });
  });

  describe('getStockTickerData (corrupt cache record)', () => {
    // The cached branch used to cast raw JSON. These pin the behaviours that
    // changed when it moved onto the shared parser — none of them are covered
    // by the field-mapping test above, which passes either way.

    it('falls through to the provider instead of 500ing on malformed JSON', async () => {
      // Before: JSON.parse threw out of an un-wrapped branch → 500.
      mockRedis.get.mockResolvedValueOnce('{not json');
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'OK',
        record: makeStockRecord(185.5),
      });

      const result = await service.getStockTickerData('AAPL');

      expect(result.ticker).toBe('AAPL');
      expect(result.price).toBe('185.5');
      expect(mockStockRefresh.fetchQuoteOnDemand).toHaveBeenCalledWith('AAPL');
    });

    it('does not serve a record with no usable ticker', async () => {
      // Before: returned 200 with `ticker: undefined` dropped from the body.
      mockRedis.get.mockResolvedValueOnce(
        JSON.stringify({ price: 185.5, assetType: 'STOCK' }),
      );
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'OK',
        record: makeStockRecord(190),
      });

      const result = await service.getStockTickerData('AAPL');

      expect(result.ticker).toBe('AAPL');
      expect(result.price).toBe('190');
    });
  });

  // ─── on-demand quotes ────────────────────────────────────────────

  describe('getStockTickerData (on-demand quote)', () => {
    it('serves a fresh shared record without asking the provider', async () => {
      mockRedis.get.mockResolvedValueOnce(
        agedEntry(185.5, 'STOCK', 'AAPL', 60),
      );

      const result = await service.getStockTickerData('AAPL');

      expect(result.price).toBe('185.5');
      expect(mockRedis.get).toHaveBeenCalledTimes(1);
      expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:AAPL');
      expect(mockStockRefresh.fetchQuoteOnDemand).not.toHaveBeenCalled();
    });

    it('does NOT serve a shared record that is too old (a sold position)', async () => {
      // The shared cache keeps a record for 7 days and refreshes only held
      // listings, so this price could be days old.
      mockRedis.get
        .mockResolvedValueOnce(agedEntry(100, 'STOCK', 'AAPL', 3 * 86400))
        .mockResolvedValueOnce(null);
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'OK',
        record: makeStockRecord(185.5),
      });

      const result = await service.getStockTickerData('AAPL');

      expect(result.price).toBe('185.5');
    });

    it('does NOT serve a shared record whose age is unknown', async () => {
      // A record written before `updatedAt` existed, or by a writer that
      // does not set it: unknown age must never pass as recent.
      mockRedis.get
        .mockResolvedValueOnce(
          JSON.stringify({ ticker: 'AAPL', assetType: 'STOCK', price: 100 }),
        )
        .mockResolvedValueOnce(null);
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'OK',
        record: makeStockRecord(185.5),
      });

      const result = await service.getStockTickerData('AAPL');

      expect(result.price).toBe('185.5');
    });

    it('fetches a listing nobody holds and keeps it in the on-demand cache only', async () => {
      mockRedis.get.mockResolvedValue(null);
      const record = makeStockRecord(512, '0700.HK');
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'OK',
        record,
      });

      const result = await service.getStockTickerData('0700.HK');

      expect(result).toMatchObject({ ticker: '0700.HK', price: '512' });
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'quote:STOCK:0700.HK',
        JSON.stringify(record),
        300,
      );
    });

    it('serves a fresh on-demand record without asking the provider again', async () => {
      mockRedis.get
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(JSON.stringify(makeStockRecord(512, '0700.HK')));

      const result = await service.getStockTickerData('0700.HK');

      expect(result.price).toBe('512');
      expect(mockRedis.get).toHaveBeenLastCalledWith('quote:STOCK:0700.HK');
      expect(mockStockRefresh.fetchQuoteOnDemand).not.toHaveBeenCalled();
    });

    it.each([['FETCH_ERROR'], ['NOT_CONFIGURED']])(
      'answers 503 on %s, never an older record',
      async (status) => {
        mockRedis.get
          .mockResolvedValueOnce(agedEntry(100, 'STOCK', 'AAPL', 3 * 86400))
          .mockResolvedValueOnce(null);
        mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({ status });

        await expectHttpErrorCode(
          () => service.getStockTickerData('AAPL'),
          503,
          'PRICE_DATA_UNAVAILABLE',
        );
        expect(mockRedis.set).not.toHaveBeenCalled();
      },
    );

    it('answers 503 FINNHUB_RATE_LIMITED when the limiter is exhausted', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockStockRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        status: 'RATE_LIMITED',
      });

      await expectHttpErrorCode(
        () => service.getStockTickerData('AAPL'),
        503,
        'FINNHUB_RATE_LIMITED',
      );
    });

    it('answers 404 for a symbol the provider does not know', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockStockRefresh.fetchQuoteOnDemand.mockRejectedValueOnce(
        new InvalidStockSymbolError('NOPE'),
      );

      await expectHttpErrorCode(
        () => service.getStockTickerData('NOPE'),
        404,
        'STOCK_SYMBOL_NOT_FOUND',
      );
    });
  });

  describe('getCryptoTickerData (on-demand quote)', () => {
    it('serves a fresh shared record without asking the providers', async () => {
      mockRedis.get.mockResolvedValueOnce(
        agedEntry(95000, 'CRYPTO', 'BTC', 60),
      );

      const result = await service.getCryptoTickerData('BTC', 'crypto-btc');

      expect(result.price).toBe('95000');
      expect(mockCryptoRefresh.fetchQuoteOnDemand).not.toHaveBeenCalled();
    });

    it('fetches an asset nobody holds and keeps it in the on-demand cache only', async () => {
      // Before: Redis-only, so this was a 503 forever.
      mockRedis.get.mockResolvedValue(null);
      mockCryptoRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        price: 0.42,
        change24h: 2.53,
      });

      const result = await service.getCryptoTickerData('DOGE', 'crypto-doge');

      expect(result).toMatchObject({
        ticker: 'DOGE',
        assetType: 'CRYPTO',
        price: '0.42',
        changePercent: '0.0253',
      });
      expect(mockCryptoRefresh.fetchQuoteOnDemand).toHaveBeenCalledWith(
        'crypto-doge',
      );
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
      const [key, , ttl] = mockRedis.set.mock.calls[0] as [
        string,
        string,
        number,
      ];
      expect(key).toBe('quote:CRYPTO:crypto-doge');
      expect(ttl).toBe(300);
    });

    it('does NOT serve a shared record that is too old', async () => {
      mockRedis.get
        .mockResolvedValueOnce(agedEntry(1, 'CRYPTO', 'DOGE', 3 * 86400))
        .mockResolvedValueOnce(null);
      mockCryptoRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        price: 0.42,
        change24h: null,
      });

      const result = await service.getCryptoTickerData('DOGE', 'crypto-doge');

      expect(result.price).toBe('0.42');
      // Null when the provider omitted it — never a fabricated "0".
      expect(result.changePercent).toBeNull();
    });

    it('serves a fresh on-demand record without asking the providers again', async () => {
      mockRedis.get
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(agedEntry(0.42, 'CRYPTO', 'DOGE', 30));

      const result = await service.getCryptoTickerData('DOGE', 'crypto-doge');

      expect(result.price).toBe('0.42');
      expect(mockCryptoRefresh.fetchQuoteOnDemand).not.toHaveBeenCalled();
    });

    it('never hands one caller the ticker text another caller typed', async () => {
      // The on-demand record is keyed by the asset id alone; the ticker is
      // only what a caller put in the path.
      mockRedis.get
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(agedEntry(0.42, 'CRYPTO', 'ANYTHING', 30));

      const result = await service.getCryptoTickerData('DOGE', 'crypto-doge');

      expect(result.ticker).toBe('DOGE');
    });

    it('answers 503 when no price is available, never an older record', async () => {
      mockRedis.get
        .mockResolvedValueOnce(agedEntry(1, 'CRYPTO', 'DOGE', 3 * 86400))
        .mockResolvedValueOnce(null);
      mockCryptoRefresh.fetchQuoteOnDemand.mockResolvedValueOnce(null);

      await expectHttpErrorCode(
        () => service.getCryptoTickerData('DOGE', 'crypto-doge'),
        503,
        'PRICE_DATA_UNAVAILABLE',
      );
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('treats an unreadable record as a miss', async () => {
      mockRedis.get.mockResolvedValueOnce('{not json').mockResolvedValue(null);
      mockCryptoRefresh.fetchQuoteOnDemand.mockResolvedValueOnce({
        price: 0.42,
        change24h: null,
      });

      const result = await service.getCryptoTickerData('DOGE', 'crypto-doge');

      expect(result.price).toBe('0.42');
    });
  });

  // ─── getBatchPriceDetails ─────────────────────────────────────────────────

  describe('getBatchPriceDetails', () => {
    describe('fast path — all prices in Redis', () => {
      it('returns prices for all tickers when all are cached', async () => {
        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL'))
          .mockResolvedValueOnce(makeCachedEntry(420.3, 'STOCK', 'MSFT'));

        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
          { assetType: 'STOCK', ticker: 'MSFT' },
        ]);

        expect(result).toEqual(rawMap({ AAPL: 185.5, MSFT: 420.3 }));
      });

      it('uses the correct Redis key format for each asset type', async () => {
        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL'))
          .mockResolvedValueOnce(makeCachedEntry(95000, 'CRYPTO', 'BTC'));

        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
          {
            assetType: 'CRYPTO',
            ticker: 'BTC',
            cryptoAssetId: 'crypto-btc',
          },
        ]);

        expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:AAPL');
        expect(mockRedis.get).toHaveBeenCalledWith('price:CRYPTO:crypto-btc');
      });

      it('keys a STOCK on its LISTING, so two listings typed the same way never share a price (ADR-76 amendment)', async () => {
        mockRedis.get.mockImplementation((key: string) =>
          Promise.resolve(
            key === 'price:STOCK:SHOP.TO'
              ? makeCachedEntry(150, 'STOCK', 'SHOP.TO')
              : key === 'price:STOCK:SHOP'
                ? makeCachedEntry(110, 'STOCK', 'SHOP')
                : null,
          ),
        );

        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'SHOP', canonicalSymbol: 'SHOP.TO' },
          { assetType: 'STOCK', ticker: 'SHOP', canonicalSymbol: 'SHOP' },
        ]);

        // Result keys follow the same rule (see `priceResultKey`).
        expect(result).toEqual(rawMap({ 'SHOP.TO': 150, SHOP: 110 }));
      });

      it('falls back to the typed ticker when a legacy row has no canonical symbol', async () => {
        mockRedis.get.mockResolvedValueOnce(
          makeCachedEntry(185.5, 'STOCK', 'AAPL'),
        );

        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL', canonicalSymbol: null },
        ]);

        expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:AAPL');
        expect(result).toEqual(rawMap({ AAPL: 185.5 }));
      });

      it('returns CRYPTO prices keyed by cryptoAssetId so duplicate symbols do not collide', async () => {
        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(95000, 'CRYPTO', 'BTC'))
          .mockResolvedValueOnce(makeCachedEntry(0.01, 'CRYPTO', 'BTC'));

        const result = await service.getBatchPriceDetails([
          {
            assetType: 'CRYPTO',
            ticker: 'BTC',
            cryptoAssetId: 'crypto-bitcoin',
          },
          {
            assetType: 'CRYPTO',
            ticker: 'BTC',
            cryptoAssetId: 'crypto-btc-token',
          },
        ]);

        expect(result).toEqual(
          rawMap({
            'crypto-bitcoin': 95000,
            'crypto-btc-token': 0.01,
          }),
        );
      });

      it('throws MISSING_CRYPTO_ASSET_ID when a CRYPTO batch request omits cryptoAssetId', async () => {
        await expectBadRequestErrorCode(
          () =>
            service.getBatchPriceDetails([
              { assetType: 'CRYPTO', ticker: 'BTC' },
            ]),
          'MISSING_CRYPTO_ASSET_ID',
        );
        expect(mockRedis.get).not.toHaveBeenCalled();
      });

      it('returns empty object when tickers array is empty', async () => {
        const result = await service.getBatchPriceDetails([]);
        expect(result).toEqual({});
        expect(mockRedis.get).not.toHaveBeenCalled();
      });

      it('omits tickers with null price in the cached payload', async () => {
        mockRedis.get.mockResolvedValueOnce(
          JSON.stringify({ ticker: 'AAPL', price: null }),
        );

        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(result).toEqual({});
      });
    });

    describe('default timeoutMs=0 — silent omit on miss (backward compat)', () => {
      it('silently omits tickers missing from Redis when no timeout is set', async () => {
        mockRedis.get.mockResolvedValue(null);

        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(result).toEqual({});
      });

      it('does not throw for missing tickers when timeoutMs=0', async () => {
        mockRedis.get.mockResolvedValue(null);

        await expect(
          service.getBatchPriceDetails(
            [{ assetType: 'STOCK', ticker: 'AAPL' }],
            0,
          ),
        ).resolves.toEqual({});
      });
    });

    describe('off-hours self-heal', () => {
      it('triggers an on-demand prime for a STOCK missing from Redis', async () => {
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: '2828.HK' },
        ]);

        expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledWith(
          '2828.HK',
          '2828.HK',
          'priority',
        );
      });

      it('routes the prime by canonicalSymbol, not the user-facing ticker', async () => {
        mockRedis.get.mockResolvedValue(null);

        // Non-US position: ticker has no dot ("VOD") but canonicalSymbol does
        // ("VOD.L"). Passing ticker as the router would mis-route to Finnhub.
        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'VOD', canonicalSymbol: 'VOD.L' },
        ]);

        expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledWith(
          'VOD',
          'VOD.L',
          'priority',
        );
      });

      it('falls back to ticker as the router when canonicalSymbol is absent', async () => {
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledWith(
          'AAPL',
          'AAPL',
          'priority',
        );
      });

      describe('tries one listing at most once per refresh interval', () => {
        afterEach(() => {
          jest.useRealTimers();
        });

        const load = () =>
          service.getBatchPriceDetails(
            [{ assetType: 'STOCK', ticker: 'AAPL' }],
            0,
            'omit',
          );

        it('skips a second try within 60 s, then tries again', async () => {
          jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
          mockRedis.get.mockResolvedValue(null);

          await load();
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(1);

          jest.setSystemTime(new Date('2026-01-01T00:01:00.000Z'));
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(2);
        });

        it('lets the next load try again when the try got no Finnhub slot', async () => {
          mockRedis.get.mockResolvedValue(null);
          mockStockRefresh.primeCacheIfMissing.mockResolvedValueOnce(
            'RATE_LIMITED',
          );

          await load();
          await new Promise((r) => setImmediate(r));
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(2);
        });

        it('guards each listing on its own', async () => {
          mockRedis.get.mockResolvedValue(null);

          await load();
          await service.getBatchPriceDetails(
            [{ assetType: 'STOCK', ticker: 'MSFT' }],
            0,
            'omit',
          );
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(2);
        });

        it('tries a chronically failing listing only every 5 minutes', async () => {
          jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
          missMarkers.set('price_miss:STOCK:AAPL', chronicSince());
          mockRedis.get.mockResolvedValue(null);

          await load();
          jest.setSystemTime(new Date('2026-01-01T00:04:59.000Z'));
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(1);

          jest.setSystemTime(new Date('2026-01-01T00:05:00.000Z'));
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(2);
        });

        it('does not slow a listing that only just failed', async () => {
          jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
          missMarkers.set('price_miss:STOCK:AAPL', justFailedSince());
          mockRedis.get.mockResolvedValue(null);

          await load();
          jest.setSystemTime(new Date('2026-01-01T00:01:00.000Z'));
          await load();
          expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledTimes(2);
        });
      });

      it('does not prime a STOCK already warm in Redis', async () => {
        mockRedis.get.mockResolvedValue(makeCachedEntry(123));

        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(mockStockRefresh.primeCacheIfMissing).not.toHaveBeenCalled();
      });

      it('primes CRYPTO misses through the batched crypto self-heal, not the stock path', async () => {
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails([
          { assetType: 'CRYPTO', ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);

        expect(mockStockRefresh.primeCacheIfMissing).not.toHaveBeenCalled();
        expect(mockCryptoRefresh.primeCacheForAssets).toHaveBeenCalledWith([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
      });

      it('batches ALL missing cryptos into one prime call', async () => {
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails([
          { assetType: 'CRYPTO', ticker: 'BTC', cryptoAssetId: 'btc-id' },
          { assetType: 'CRYPTO', ticker: 'ETH', cryptoAssetId: 'eth-id' },
        ]);

        expect(mockCryptoRefresh.primeCacheForAssets).toHaveBeenCalledTimes(1);
        expect(mockCryptoRefresh.primeCacheForAssets).toHaveBeenCalledWith([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
          { ticker: 'ETH', cryptoAssetId: 'eth-id' },
        ]);
      });

      it('does not prime a CRYPTO already warm in Redis', async () => {
        mockRedis.get.mockResolvedValue(
          makeCachedEntry(60000, 'CRYPTO', 'BTC'),
        );

        await service.getBatchPriceDetails([
          { assetType: 'CRYPTO', ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);

        expect(mockCryptoRefresh.primeCacheForAssets).not.toHaveBeenCalled();
      });
    });

    describe('polling path — ticker appears in Redis during polling', () => {
      it('returns the price once it appears in Redis during polling', async () => {
        jest.useFakeTimers();

        // First pass: miss. Second pass (after poll): hit.
        mockRedis.get
          .mockResolvedValueOnce(null) // first pass
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL')); // poll hit

        const resultPromise = service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'AAPL' }],
          5_000,
        );

        // Advance past the 500ms polling interval
        await jest.advanceTimersByTimeAsync(500);

        const result = await resultPromise;
        expect(result).toEqual(rawMap({ AAPL: 185.5 }));

        jest.useRealTimers();
      });

      it('resolves correctly when some tickers are cached immediately and others appear during polling', async () => {
        jest.useFakeTimers();

        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL')) // AAPL: first pass hit
          .mockResolvedValueOnce(null) // MSFT: first pass miss
          .mockResolvedValueOnce(makeCachedEntry(420.3, 'STOCK', 'MSFT')); // MSFT: poll hit

        const resultPromise = service.getBatchPriceDetails(
          [
            { assetType: 'STOCK', ticker: 'AAPL' },
            { assetType: 'STOCK', ticker: 'MSFT' },
          ],
          5_000,
        );

        await jest.advanceTimersByTimeAsync(500);

        const result = await resultPromise;
        expect(result).toEqual(rawMap({ AAPL: 185.5, MSFT: 420.3 }));

        jest.useRealTimers();
      });
    });

    describe('batched reads', () => {
      it('reads every ticker in ONE round-trip, not one GET per holding', async () => {
        mockRedis.get.mockImplementation((key: string) =>
          Promise.resolve(
            makeCachedEntry(1, 'STOCK', key.replace('price:STOCK:', '')),
          ),
        );

        await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
          { assetType: 'STOCK', ticker: 'MSFT' },
          { assetType: 'STOCK', ticker: 'NVDA' },
        ]);

        // This is the hot path for /positions/open AND /portfolio/nav on every
        // dashboard refresh, so a per-ticker loop costs one round-trip per
        // holding on each.
        expect(mockRedis.mget).toHaveBeenCalledTimes(1);
        expect(mockRedis.mget).toHaveBeenCalledWith([
          'price:STOCK:AAPL',
          'price:STOCK:MSFT',
          'price:STOCK:NVDA',
        ]);
      });

      it('treats an unparseable payload as a gap, not a half-price', async () => {
        mockRedis.get.mockResolvedValue('{not json');
        const result = await service.getBatchPriceDetails([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);
        expect(result).toEqual({});
      });
    });

    describe('negative cache — a known-unpriceable ticker skips the wait', () => {
      it('does not wait at all when every missing ticker is already marked', async () => {
        // The reported symptom: a delisted ticker re-misses on EVERY request,
        // so the poll cost the full timeout on every dashboard refresh — on
        // both /portfolio/nav and /positions/open concurrently.
        missMarkers.set('price_miss:STOCK:DEAD', chronicSince());
        mockRedis.get.mockResolvedValue(null);

        const started = Date.now();
        const result = await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD' }],
          3_000,
          'omit',
        );

        // Real timers on purpose: the assertion is that no wall-clock time was
        // spent, which a fake-timer test could not distinguish.
        expect(Date.now() - started).toBeLessThan(500);
        // Still a GAP, never a fabricated price.
        expect(result).toEqual({});
      });

      it('reads the miss marker under the LISTING key, like the price key', async () => {
        // The marker and the price key derive from one suffix; a marker keyed
        // on the typed ticker would never match and the wait would never skip.
        missMarkers.set('price_miss:STOCK:DEAD.TO', chronicSince());
        mockRedis.get.mockResolvedValue(null);

        const started = Date.now();
        const result = await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD', canonicalSymbol: 'DEAD.TO' }],
          3_000,
          'omit',
        );

        expect(Date.now() - started).toBeLessThan(500);
        expect(result).toEqual({});
      });

      it('STILL waits on a first failure — slow is not the same as unpriceable', async () => {
        jest.useFakeTimers();
        // A rate-limited prime, a provider cooldown, or a mass-cold cache all
        // look identical to a delisted symbol at the deadline. Skipping on the
        // first failure would turn "slow but recoverable" into a gap — and on
        // /portfolio/nav, which fails loud, into a 503 where the old code
        // returned a slow 200.
        missMarkers.set('price_miss:STOCK:COLD', justFailedSince());
        let reads = 0;
        mockRedis.get.mockImplementation((key: string) => {
          if (key !== 'price:STOCK:COLD') return Promise.resolve(null);
          reads++;
          return Promise.resolve(
            reads === 1 ? null : makeCachedEntry(42, 'STOCK', 'COLD'),
          );
        });

        const p = service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'COLD' }],
          3_000,
          'omit',
        );
        await jest.advanceTimersByTimeAsync(3_000);
        const result = await p;

        expect(reads).toBeGreaterThan(1); // it waited
        expect(result.COLD).toBeDefined(); // and caught the recovery
        jest.useRealTimers();
      });

      it('preserves the ORIGINAL first-failure instant when renewing a marker', async () => {
        // Renewing must not reset the chronic clock, or a ticker polled on
        // every refresh could never age into "chronic".
        const original = justFailedSince();
        missMarkers.set('price_miss:STOCK:COLD', original);
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'COLD' }],
          600,
          'omit',
        );

        expect(mockRedis.setMany).toHaveBeenCalledWith([
          expect.objectContaining({
            key: 'price_miss:STOCK:COLD',
            value: original,
          }),
        ]);
      });

      it("renews a chronic ticker's marker so it does not lapse back to slow", async () => {
        const since = chronicSince();
        missMarkers.set('price_miss:STOCK:DEAD', since);
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD' }],
          3_000,
          'omit',
        );

        expect(mockRedis.setMany).toHaveBeenCalledWith([
          expect.objectContaining({
            key: 'price_miss:STOCK:DEAD',
            value: since,
          }),
        ]);
      });

      it('picks up a skipped ticker whose price arrives during the poll', async () => {
        jest.useFakeTimers();
        // The re-read exists for exactly this: we did not wait for DEAD, but
        // time passed waiting for COLD, and DEAD's background prime landed.
        missMarkers.set('price_miss:STOCK:DEAD', chronicSince());
        let deadReads = 0;
        mockRedis.get.mockImplementation((key: string) => {
          if (key === 'price:STOCK:DEAD') {
            deadReads++;
            return Promise.resolve(
              deadReads === 1 ? null : makeCachedEntry(7, 'STOCK', 'DEAD'),
            );
          }
          return Promise.resolve(null);
        });

        const p = service.getBatchPriceDetails(
          [
            { assetType: 'STOCK', ticker: 'DEAD' },
            { assetType: 'STOCK', ticker: 'COLD' },
          ],
          3_000,
          'omit',
        );
        await jest.advanceTimersByTimeAsync(3_000);
        const result = await p;

        // Reported, not written off as a gap.
        expect(result.DEAD).toBeDefined();
        // ...and it must NOT then be re-marked as failing.
        const marked = (
          mockRedis.setMany.mock.calls as [{ key: string }[]][]
        ).flatMap(([entries]) => entries.map((e) => e.key));
        expect(marked).not.toContain('price_miss:STOCK:DEAD');
        jest.useRealTimers();
      });

      it('still fires the background self-heal prime for a skipped ticker', async () => {
        // Skipping the WAIT must not skip the recovery mechanism — the price
        // key is only ever written by these primes, never by the poll.
        missMarkers.set('price_miss:STOCK:DEAD', chronicSince());
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD' }],
          3_000,
          'omit',
        );

        expect(mockStockRefresh.primeCacheIfMissing).toHaveBeenCalledWith(
          'DEAD',
          'DEAD',
          'priority',
        );
      });

      it("uses a TTL short enough that a recovered ticker's marker lapses", async () => {
        // The marker is only renewed while the ticker is still missing, so a
        // SHORT ttl is what stops it outliving the failure. With a long one, a
        // single whole-batch hiccup would stamp every holding and, an hour
        // later, deny a genuinely-cold ticker its poll on the first miss.
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD' }],
          600,
          'omit',
        );

        const [[entries]] = mockRedis.setMany.mock.calls as [
          { key: string; ttlSeconds: number }[],
        ][];
        expect(entries[0].ttlSeconds).toBeLessThanOrEqual(15 * 60);
      });

      it('records a marker after waiting in vain, so the next request is fast', async () => {
        mockRedis.get.mockResolvedValue(null);

        await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'DEAD' }],
          600,
          'omit',
        );

        expect(mockRedis.setMany).toHaveBeenCalledWith([
          expect.objectContaining({ key: 'price_miss:STOCK:DEAD' }),
        ]);
      });

      it('a marker never delays a recovery — a real price short-circuits it', async () => {
        // The marker is only consulted for a ticker whose price is ALSO
        // absent, so the moment a price lands it is returned immediately.
        missMarkers.set('price_miss:STOCK:AAPL', chronicSince());
        mockRedis.get.mockResolvedValue(
          makeCachedEntry(185.5, 'STOCK', 'AAPL'),
        );

        const result = await service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'AAPL' }],
          3_000,
          'omit',
        );
        expect(result).toEqual(rawMap({ AAPL: 185.5 }));
      });

      it('still waits for the tickers that are NOT marked', async () => {
        jest.useFakeTimers();
        missMarkers.set('price_miss:STOCK:DEAD', chronicSince());
        // DEAD stays missing; FRESH is a genuinely cold cache that the
        // self-heal prime fills DURING the poll — the case the wait exists
        // for. FRESH must miss the first pass, or this would prove nothing.
        let freshReads = 0;
        mockRedis.get.mockImplementation((key: string) => {
          if (key !== 'price:STOCK:FRESH') return Promise.resolve(null);
          freshReads++;
          return Promise.resolve(
            freshReads === 1 ? null : makeCachedEntry(10, 'STOCK', 'FRESH'),
          );
        });

        const p = service.getBatchPriceDetails(
          [
            { assetType: 'STOCK', ticker: 'DEAD' },
            { assetType: 'STOCK', ticker: 'FRESH' },
          ],
          3_000,
          'omit',
        );
        await jest.advanceTimersByTimeAsync(3_000);
        const result = await p;

        // Proves the wait still happened for the unmarked ticker.
        expect(freshReads).toBeGreaterThan(1);
        expect(result.FRESH).toBeDefined();
        expect(result.DEAD).toBeUndefined();
        jest.useRealTimers();
      });
    });

    describe('timeout — throws PRICE_DATA_UNAVAILABLE after deadline', () => {
      it('throws ServiceUnavailableException with PRICE_DATA_UNAVAILABLE when ticker never appears', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null); // always a miss

        // Attach the rejection handler BEFORE advancing timers to prevent unhandled rejection
        const assertion = expect(
          service.getBatchPriceDetails(
            [{ assetType: 'STOCK', ticker: 'AAPL' }],
            1_000,
          ),
        ).rejects.toThrow(ServiceUnavailableException);

        await jest.advanceTimersByTimeAsync(1_500);
        await assertion;

        jest.useRealTimers();
      });

      it('includes the missing ticker names and PRICE_DATA_UNAVAILABLE errorCode in the exception', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null);

        let caughtError: unknown;
        const callPromise = service.getBatchPriceDetails(
          [
            { assetType: 'STOCK', ticker: 'AAPL' },
            {
              assetType: 'CRYPTO',
              ticker: 'BTC',
              cryptoAssetId: 'crypto-btc',
            },
          ],
          1_000,
        );
        // Attach handler before advancing to prevent unhandled rejection
        callPromise.catch((err) => {
          caughtError = err;
        });

        await jest.advanceTimersByTimeAsync(1_500);
        // Allow the catch handler to run
        await Promise.resolve();

        expect(caughtError).toBeInstanceOf(ServiceUnavailableException);
        const response = (
          caughtError as ServiceUnavailableException
        ).getResponse() as { errorCode: string; tickers: string[] };
        expect(response.errorCode).toBe('PRICE_DATA_UNAVAILABLE');
        expect(response.tickers).toContain('AAPL');
        expect(response.tickers).toContain('BTC');

        jest.useRealTimers();
      });

      it('applies the same timeout logic to CRYPTO tickers, not just STOCK', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null);

        const assertion = expect(
          service.getBatchPriceDetails(
            [
              {
                assetType: 'CRYPTO',
                ticker: 'BTC',
                cryptoAssetId: 'crypto-btc',
              },
            ],
            1_000,
          ),
        ).rejects.toThrow(ServiceUnavailableException);

        await jest.advanceTimersByTimeAsync(1_500);
        await assertion;

        jest.useRealTimers();
      });
    });

    describe("onMissing='omit' — polls but returns partial instead of throwing", () => {
      it('returns the resolved subset and omits the still-missing ticker after the deadline', async () => {
        jest.useFakeTimers();

        // AAPL warm, MSFT never appears.
        mockRedis.get.mockImplementation((key: string) =>
          Promise.resolve(
            key === 'price:STOCK:AAPL'
              ? JSON.stringify({ price: 120, change: 1, changePercent: 0.5 })
              : null,
          ),
        );

        const callPromise = service.getBatchPriceDetails(
          [
            { assetType: 'STOCK', ticker: 'AAPL' },
            { assetType: 'STOCK', ticker: 'MSFT' },
          ],
          1_000,
          'omit',
        );
        await jest.advanceTimersByTimeAsync(1_500);
        const result = await callPromise;

        expect(result.AAPL?.price).toBe(120);
        expect(result.MSFT).toBeUndefined();

        jest.useRealTimers();
      });

      it('still polls: a ticker that appears mid-window is returned, not omitted', async () => {
        jest.useFakeTimers();

        let ready = false;
        mockRedis.get.mockImplementation(() =>
          Promise.resolve(
            ready
              ? JSON.stringify({ price: 99, change: null, changePercent: null })
              : null,
          ),
        );

        const callPromise = service.getBatchPriceDetails(
          [{ assetType: 'STOCK', ticker: 'AAPL' }],
          2_000,
          'omit',
        );
        // First poll cycle misses; the price lands before the second.
        await jest.advanceTimersByTimeAsync(400);
        ready = true;
        await jest.advanceTimersByTimeAsync(1_800);
        const result = await callPromise;

        expect(result.AAPL?.price).toBe(99);

        jest.useRealTimers();
      });
    });
  });

  // ─── getLiveBenchmarkPricesByKey ─────────────────────────────────────────────

  describe('getLiveBenchmarkPricesByKey', () => {
    it('returns a Decimal map keyed by resolved key (stock → ticker, crypto → assetId)', async () => {
      // Resolve by Redis key, not call order, so the test does not assume the
      // method builds stock entries before crypto.
      const byKey: Record<string, string> = {
        'price:STOCK:SPY': makeCachedEntry(480.5, 'STOCK', 'SPY'),
        'price:STOCK:QQQ': makeCachedEntry(390.25, 'STOCK', 'QQQ'),
        'price:CRYPTO:crypto-btc': makeCachedEntry(96000, 'CRYPTO', 'BTC'),
      };
      mockRedis.get.mockImplementation((key: string) =>
        Promise.resolve(byKey[key] ?? null),
      );

      const result = await service.getLiveBenchmarkPricesByKey(
        ['SPY', 'QQQ'],
        new Map([['BTC', 'crypto-btc']]),
      );

      expect(result.get('SPY')?.toString()).toBe('480.5');
      expect(result.get('QQQ')?.toString()).toBe('390.25');
      expect(result.get('crypto-btc')?.toString()).toBe('96000');
      expect([...result.keys()].sort()).toEqual(['QQQ', 'SPY', 'crypto-btc']);
    });

    it('omits a benchmark whose live price is missing (non-blocking, never throws)', async () => {
      mockRedis.get.mockResolvedValue(null); // nothing cached

      const result = await service.getLiveBenchmarkPricesByKey(
        ['SPY'],
        new Map(),
      );

      expect(result.size).toBe(0);
    });

    it('does no Redis read for empty input', async () => {
      const result = await service.getLiveBenchmarkPricesByKey([], new Map());

      expect(result.size).toBe(0);
      expect(mockRedis.get).not.toHaveBeenCalled();
    });
  });

  // ─── searchStockSymbols ──────────────────────────────────────────────────────

  describe('getSymbolInfo', () => {
    it('gives the rate-limit slot back after the Finnhub call', async () => {
      redisGet.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.getSymbolInfo.mockResolvedValueOnce({
        exchange: 'NASDAQ',
        currency: 'USD',
      });

      await service.getSymbolInfo('aapl');

      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('live');
      expect(SLOT.release).toHaveBeenCalledTimes(1);
    });

    it('gives the slot back when the Finnhub call fails', async () => {
      redisGet.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.getSymbolInfo.mockRejectedValueOnce(
        new Error('Finnhub API error: 500'),
      );

      await expect(service.getSymbolInfo('AAPL')).rejects.toThrow();
      expect(SLOT.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('searchStockSymbols', () => {
    const US_EXCHANGE = {
      id: 'ex-us',
      exchangeCode: 'US',
      name: 'US Exchanges',
      currency: 'USD',
    };
    const MX_EXCHANGE = {
      id: 'ex-mx',
      exchangeCode: 'MX',
      name: 'Bolsa Mexicana',
      currency: 'MXN',
    };
    // HK exchange's nominal currency is HKD, but an RMB dual-counter (80xxx) or a
    // USD-traded HK listing has a DIFFERENT per-symbol StockAsset.currency.
    const HK_EXCHANGE = {
      id: 'ex-hk',
      exchangeCode: 'HK',
      name: 'Hong Kong Stock Exchange',
      currency: 'HKD',
    };

    it('returns empty result and makes no upstream calls for empty or whitespace query', async () => {
      const result = await service.searchStockSymbols('   ');
      expect(result).toEqual({ query: '', matches: [] });
      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
    });

    it('serves cached results from Redis without consuming rate limit or calling Finnhub', async () => {
      const cached = {
        query: 'AAPL',
        matches: [
          {
            canonicalSymbol: 'AAPL',
            displaySymbol: 'AAPL',
            description: 'APPLE INC',
            exchange: US_EXCHANGE,
          },
        ],
      };
      mockRedis.get.mockResolvedValueOnce(JSON.stringify(cached));

      const result = await service.searchStockSymbols('aapl');

      expect(result).toEqual(cached);
      expect(mockRedis.get).toHaveBeenCalledWith('stock_search:AAPL');
      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
    });

    it('rate-limited + empty DB → falls back to the DB, then throws FINNHUB_RATE_LIMITED (never a fabricated "no matches")', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([]); // nothing known locally

      let caught: unknown;
      try {
        await service.searchStockSymbols('AAPL', { lane: 'interactive' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ServiceUnavailableException);
      const response = (
        caught as ServiceUnavailableException
      ).getResponse() as { errorCode: string };
      expect(response.errorCode).toBe('FINNHUB_RATE_LIMITED');
      // Finnhub skipped (no slot); the DB WAS consulted; nothing cached on failure.
      expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
      // Both lookups run: symbol-prefix AND (since the prefix was empty) the
      // company-name fill — so a name query still resolves even with no prefix hit.
      expect(mockPrisma.stockAsset.findMany).toHaveBeenCalledTimes(2);
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('the non-interactive `live` lane does NOT fall back to the DB — it throws FINNHUB_RATE_LIMITED (import must resolve from the provider only)', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);

      let caught: unknown;
      try {
        await service.searchStockSymbols('AAPL', { lane: 'live' });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (caught as ServiceUnavailableException).getResponse(),
      ).toMatchObject({ errorCode: 'FINNHUB_RATE_LIMITED' });
      // No DB fallback for the live lane.
      expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
      // The lane routes to the 'live' limiter slot, NOT the reserved 'interactive' one.
      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('live');
    });

    it('filters out non-allowed types (Warrant, Right, Bond)', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
        {
          symbol: 'AAPL.WT',
          displaySymbol: 'AAPL.WT',
          description: 'APPLE WARRANT',
          type: 'Warrant',
        },
        {
          symbol: 'AAPL.R',
          displaySymbol: 'AAPL.R',
          description: 'APPLE RIGHT',
          type: 'Right',
        },
        {
          symbol: 'AAPL.B',
          displaySymbol: 'AAPL.B',
          description: 'APPLE BOND',
          type: 'Bond',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);

      const result = await service.searchStockSymbols('AAPL');

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].canonicalSymbol).toBe('AAPL');
    });

    it('Finnhub path: a match carries the per-symbol StockAsset.currency (HK RMB counter → CNY, not the exchange HKD)', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: '80700.HK',
          displaySymbol: '80700.HK',
          description: 'TENCENT-R',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([HK_EXCHANGE]);
      // the currency lookup finds the RMB counter as CNY in the master
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
        { canonicalSymbol: '80700.HK', currency: 'CNY' },
      ]);

      const result = await service.searchStockSymbols('80700');

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].exchange.currency).toBe('CNY');
    });

    it('Finnhub path: falls back to the exchange currency for a symbol not yet in the master', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: '700.HK',
          displaySymbol: '700.HK',
          description: 'TENCENT',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([HK_EXCHANGE]);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([]); // not in the master yet

      const result = await service.searchStockSymbols('700');

      expect(result.matches[0].exchange.currency).toBe('HKD');
    });

    it('Finnhub path: a US class share (BRK.B) resolves to the US exchange via the string rule (see symbol-venue.ts)', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'BRK.B',
          displaySymbol: 'BRK.B',
          description: 'BERKSHIRE HATHAWAY INC-CL B',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([]); // not enumerated yet

      const result = await service.searchStockSymbols('BRK.B');

      // Suffix "B" is no venue code — the single-letter class-share rule
      // places the listing on US instead of silently dropping it.
      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].canonicalSymbol).toBe('BRK.B');
      expect(result.matches[0].exchange.exchangeCode).toBe('US');
      // The write-through persists the resolved US venue (a REAL Exchange row
      // id, so the import resolver / DB fallback can serve it later).
      const writeThrough = (
        mockPrisma.stockAsset.createMany.mock.calls as [
          { data: { canonicalSymbol: string; exchangeId: string }[] },
        ][]
      )[0][0];
      expect(writeThrough.data).toEqual([
        expect.objectContaining({
          canonicalSymbol: 'BRK.B',
          exchangeId: 'ex-us',
        }),
      ]);
    });

    it('Finnhub path: the stored master venue beats the suffix (MKC.V is NYSE, not TSX Venture)', async () => {
      const V_EXCHANGE = {
        id: 'ex-v',
        exchangeCode: 'V',
        name: 'TSX Venture Exchange',
        currency: 'CAD',
      };
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'MKC.V',
          displaySymbol: 'MKC.V',
          description: 'MCCORMICK & CO INC',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([
        US_EXCHANGE,
        V_EXCHANGE,
      ]);
      // The US enumeration stored the authoritative US venue.
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
        { canonicalSymbol: 'MKC.V', currency: 'USD', exchange: US_EXCHANGE },
      ]);

      const result = await service.searchStockSymbols('MKC.V');

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].exchange.exchangeCode).toBe('US');
      expect(result.matches[0].exchange.currency).toBe('USD');
    });

    it('DB fallback: a match uses StockAsset.currency (CNY), not the exchange HKD', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(null); // rate-limited → DB fallback
      mockPrisma.stockAsset.findMany
        .mockResolvedValueOnce([
          {
            canonicalSymbol: '80700.HK',
            name: 'TENCENT-R',
            currency: 'CNY',
            exchange: HK_EXCHANGE,
          },
        ])
        .mockResolvedValueOnce([]); // name query

      const result = await service.searchStockSymbols('80700.HK', {
        lane: 'interactive',
      });

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].exchange.currency).toBe('CNY');
    });

    it('DB fallback: falls back to the exchange currency when StockAsset.currency is null', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(null);
      mockPrisma.stockAsset.findMany
        .mockResolvedValueOnce([
          {
            canonicalSymbol: '5.HK',
            name: 'HSBC',
            currency: null,
            exchange: HK_EXCHANGE,
          },
        ])
        .mockResolvedValueOnce([]);

      const result = await service.searchStockSymbols('5.HK', {
        lane: 'interactive',
      });

      expect(result.matches[0].exchange.currency).toBe('HKD');
    });

    it('writes resolved listings through to StockAsset (create-only) on a cache miss', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
        {
          symbol: 'AAPL.MX',
          displaySymbol: 'AAPL.MX',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([
        US_EXCHANGE,
        MX_EXCHANGE,
      ]);

      await service.searchStockSymbols('AAPL');

      expect(mockPrisma.stockAsset.createMany).toHaveBeenCalledTimes(1);
      const createManyCalls = mockPrisma.stockAsset.createMany.mock.calls as [
        {
          data: {
            canonicalSymbol: string;
            name: string | null;
            exchangeId: string;
            currency: string;
          }[];
          skipDuplicates: boolean;
        },
      ][];
      const args = createManyCalls[0][0];
      expect(args.skipDuplicates).toBe(true);
      // Finnhub `description` is seeded as the provisional name (Yahoo upgrades it later).
      expect(args.data).toEqual([
        {
          canonicalSymbol: 'AAPL',
          name: 'APPLE INC',
          exchangeId: 'ex-us',
          currency: 'USD',
        },
        {
          canonicalSymbol: 'AAPL.MX',
          name: 'APPLE INC',
          exchangeId: 'ex-mx',
          currency: 'MXN',
        },
      ]);
    });

    it('never fails the search if the StockAsset write-through throws', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);
      mockPrisma.stockAsset.createMany.mockRejectedValueOnce(
        new Error('db down'),
      );

      const result = await service.searchStockSymbols('AAPL');
      expect(result.matches).toHaveLength(1); // search still succeeds
    });

    it('deduplicates repeated canonical symbols, keeping the first occurrence', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'META',
          displaySymbol: 'META',
          description: 'META PLATFORMS INC-CLASS A',
          type: 'Common Stock',
        },
        {
          symbol: 'META',
          displaySymbol: 'META',
          description: 'Meta Platforms Inc',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);

      const result = await service.searchStockSymbols('META');

      expect(result.matches).toHaveLength(1);
      expect(result.matches[0].canonicalSymbol).toBe('META');
      expect(result.matches[0].description).toBe('META PLATFORMS INC-CLASS A');
    });

    it('accepts ETP, ADR, Canadian DR, REIT, Preferred Stock, Equity, GDR as stock-like', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'QQQ',
          displaySymbol: 'QQQ',
          description: 'INVESCO QQQ',
          type: 'ETP',
        },
        {
          symbol: 'BABA',
          displaySymbol: 'BABA',
          description: 'ALIBABA ADR',
          type: 'ADR',
        },
        {
          symbol: 'BRK.TO',
          displaySymbol: 'BRK.TO',
          description: 'BERKSHIRE CDR',
          type: 'Canadian DR',
        },
        {
          symbol: 'O',
          displaySymbol: 'O',
          description: 'REALTY INCOME',
          type: 'REIT',
        },
        {
          symbol: 'PFD',
          displaySymbol: 'PFD',
          description: 'SOME PREFERRED',
          type: 'Preferred Stock',
        },
        {
          symbol: 'EQ',
          displaySymbol: 'EQ',
          description: 'SOME EQUITY',
          type: 'Equity',
        },
        {
          symbol: 'GDR',
          displaySymbol: 'GDR',
          description: 'SOME GDR',
          type: 'GDR',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([
        US_EXCHANGE,
        {
          id: 'ex-to',
          exchangeCode: 'TO',
          name: 'Toronto',
          currency: 'CAD',
        },
      ]);

      const result = await service.searchStockSymbols('MIXED');

      expect(result.matches.map((m) => m.canonicalSymbol).sort()).toEqual(
        ['BABA', 'BRK.TO', 'EQ', 'GDR', 'O', 'PFD', 'QQQ'].sort(),
      );
    });

    it('parses "AAPL" suffix as "US" and "AAPL.MX" suffix as "MX"; drops symbols whose suffix has no matching exchange row', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
        {
          symbol: 'AAPL.MX',
          displaySymbol: 'AAPL.MX',
          description: 'APPLE MX',
          type: 'Common Stock',
        },
        {
          symbol: 'AAPL.ZZ',
          displaySymbol: 'AAPL.ZZ',
          description: 'APPLE UNKNOWN',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([
        US_EXCHANGE,
        MX_EXCHANGE,
      ]);

      const result = await service.searchStockSymbols('AAPL');

      expect(result.matches).toHaveLength(2);
      expect(
        result.matches.find((m) => m.canonicalSymbol === 'AAPL')?.exchange,
      ).toEqual(US_EXCHANGE);
      expect(
        result.matches.find((m) => m.canonicalSymbol === 'AAPL.MX')?.exchange,
      ).toEqual(MX_EXCHANGE);
    });

    it('writes the computed result to Redis with the 24h TTL', async () => {
      mockRedis.get.mockResolvedValueOnce(null);
      mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
      mockFinnhub.searchSymbols.mockResolvedValueOnce([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'APPLE INC',
          type: 'Common Stock',
        },
      ]);
      mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);

      await service.searchStockSymbols('aapl');

      expect(mockRedis.set).toHaveBeenCalledWith(
        'stock_search:AAPL',
        expect.any(String),
        24 * 60 * 60,
      );
      const [, serialized] = mockRedis.set.mock.calls[0] as [string, string];
      const parsed = JSON.parse(serialized) as {
        matches: { canonicalSymbol: string }[];
      };
      expect(parsed.matches[0].canonicalSymbol).toBe('AAPL');
    });

    // ── DB fallback + name write-through (Phase 2) ─────────────────────────
    describe('DB fallback (Finnhub unavailable)', () => {
      it('rate-limited + DB has the symbol → serves the DB match, no Finnhub, not cached', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
          {
            canonicalSymbol: 'AAPL',
            name: 'Apple Inc.',
            exchange: US_EXCHANGE,
          },
        ]);

        const result = await service.searchStockSymbols('AAPL', {
          lane: 'interactive',
        });

        expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
        // The interactive endpoint consumes the RESERVED 'interactive' slot.
        expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('interactive');
        expect(result.matches).toEqual([
          {
            canonicalSymbol: 'AAPL',
            displaySymbol: 'AAPL',
            description: 'Apple Inc.',
            exchange: US_EXCHANGE,
          },
        ]);
        expect(mockRedis.set).not.toHaveBeenCalled(); // degraded result not cached
      });

      it('Finnhub throw (interactive) → degrades to the DB fallback', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
        mockFinnhub.searchSymbols.mockRejectedValueOnce(
          new Error('Finnhub API error: 429'),
        );
        mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
          {
            canonicalSymbol: 'AAPL',
            name: 'Apple Inc.',
            exchange: US_EXCHANGE,
          },
        ]);

        const result = await service.searchStockSymbols('AAPL', {
          lane: 'interactive',
        });

        expect(result.matches).toHaveLength(1);
        expect(result.matches[0].canonicalSymbol).toBe('AAPL');
        expect(mockRedis.set).not.toHaveBeenCalled();
      });

      it('matches by company name too (mirrors Finnhub): "apple" → finds AAPL', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        // Symbol-prefix query (startsWith "APPLE") finds nothing; the name query does.
        mockPrisma.stockAsset.findMany
          .mockResolvedValueOnce([]) // step 1: symbol prefix
          .mockResolvedValueOnce([
            // step 2: company-name
            {
              canonicalSymbol: 'AAPL',
              name: 'Apple Inc.',
              exchange: US_EXCHANGE,
            },
          ]);

        const result = await service.searchStockSymbols('apple', {
          lane: 'interactive',
        });

        expect(result.matches[0].canonicalSymbol).toBe('AAPL');
        const findManyCalls = mockPrisma.stockAsset.findMany.mock.calls as [
          { where: Record<string, unknown> },
        ][];
        // step 1 = symbol prefix; step 2 = case-insensitive name substring (the mirror).
        expect(findManyCalls[0][0].where).toMatchObject({
          canonicalSymbol: { startsWith: 'APPLE' },
        });
        expect(findManyCalls[1][0].where).toMatchObject({
          name: { contains: 'apple', mode: 'insensitive' },
        });
      });

      it('orders results exact-symbol → prefix → name-only', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        mockPrisma.stockAsset.findMany
          .mockResolvedValueOnce([
            // step 1: symbol prefix (DB returns in alphabetical order)
            {
              canonicalSymbol: 'AAPL',
              name: 'Apple Inc.',
              exchange: US_EXCHANGE,
            }, // exact
            {
              canonicalSymbol: 'AAPL.MX',
              name: 'Apple Mexico',
              exchange: MX_EXCHANGE,
            }, // prefix
          ])
          .mockResolvedValueOnce([
            // step 2: name-only
            {
              canonicalSymbol: 'AA',
              name: 'Mentions AAPL',
              exchange: US_EXCHANGE,
            },
          ]);

        const result = await service.searchStockSymbols('AAPL', {
          lane: 'interactive',
        });

        expect(result.matches.map((m) => m.canonicalSymbol)).toEqual([
          'AAPL',
          'AAPL.MX',
          'AA',
        ]);
      });

      it('keeps the exact symbol even when name-only matches would fill the cap', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        const nameFlood = Array.from({ length: 24 }, (_, i) => ({
          canonicalSymbol: `AA${i}`, // sorts alphabetically BEFORE "AAPL"
          name: 'Has AAPL in the name',
          exchange: US_EXCHANGE,
        }));
        mockPrisma.stockAsset.findMany
          .mockResolvedValueOnce([
            // step 1: symbol prefix — the exact hit, fetched in its OWN budget
            {
              canonicalSymbol: 'AAPL',
              name: 'Apple Inc.',
              exchange: US_EXCHANGE,
            },
          ])
          .mockResolvedValueOnce(nameFlood); // step 2: name-only fillers

        const result = await service.searchStockSymbols('AAPL', {
          lane: 'interactive',
        });

        // The exact symbol is never crowded out by the name flood — it ranks first.
        expect(result.matches[0].canonicalSymbol).toBe('AAPL');
        expect(result.matches).toHaveLength(25); // 1 exact + 24 fillers, at the cap
      });

      it('Finnhub throw (interactive) + empty DB → re-raises FINNHUB_RATE_LIMITED (never a fabricated empty)', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
        mockFinnhub.searchSymbols.mockRejectedValueOnce(
          new Error('Finnhub API error: 503'),
        );
        // findMany defaults to [] for both the symbol and name lookups.

        let caught: unknown;
        try {
          await service.searchStockSymbols('AAPL', { lane: 'interactive' });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ServiceUnavailableException);
        expect(
          (caught as ServiceUnavailableException).getResponse(),
        ).toMatchObject({ errorCode: 'FINNHUB_RATE_LIMITED' });
        expect(mockRedis.set).not.toHaveBeenCalled();
      });

      it('uses the symbol as description when the name is still pending (null)', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
          { canonicalSymbol: 'XYZ', name: null, exchange: US_EXCHANGE },
        ]);

        const result = await service.searchStockSymbols('XYZ', {
          lane: 'interactive',
        });
        expect(result.matches[0].description).toBe('XYZ');
      });

      it('drops rows whose exchange FK is unresolved', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(null);
        mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
          {
            canonicalSymbol: 'AAPL',
            name: 'Apple Inc.',
            exchange: US_EXCHANGE,
          },
          { canonicalSymbol: 'GHOST', name: 'Ghost', exchange: null },
        ]);

        const result = await service.searchStockSymbols('AAPL', {
          lane: 'interactive',
        });
        expect(result.matches.map((m) => m.canonicalSymbol)).toEqual(['AAPL']);
      });

      it('priority lane re-throws a Finnhub failure (no DB fallback — import must retry)', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);
        mockFinnhub.searchSymbols.mockRejectedValueOnce(
          new Error('Finnhub API error: 500'),
        );

        await expect(
          service.searchStockSymbols('AAPL', {
            lane: 'priority',
            deadlineMs: 1000,
          }),
        ).rejects.toThrow('Finnhub API error: 500');
        expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
      });

      it('priority lane waits on its own lane and gives the slot back after the call', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);
        mockFinnhub.searchSymbols.mockRejectedValueOnce(
          new Error('Finnhub API error: 500'),
        );

        await expect(
          service.searchStockSymbols('AAPL', {
            lane: 'priority',
            deadlineMs: 1000,
          }),
        ).rejects.toThrow();
        expect(mockRateLimiter.acquire).toHaveBeenCalledWith('priority', 1000);
        expect(SLOT.release).toHaveBeenCalledTimes(1);
      });

      it('priority lane gives the unsent slot back when the answer was cached while it waited', async () => {
        const cached = { query: 'AAPL', matches: [] };
        mockRedis.get
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(JSON.stringify(cached));
        mockRateLimiter.acquire.mockResolvedValueOnce(SLOT);

        await expect(
          service.searchStockSymbols('AAPL', {
            lane: 'priority',
            deadlineMs: 1000,
          }),
        ).resolves.toEqual(cached);
        expect(SLOT.cancel).toHaveBeenCalledTimes(1);
        expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
      });

      it('priority lane timeout (no slot) re-raises FINNHUB_RATE_LIMITED_TIMEOUT without touching the DB', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.acquire.mockResolvedValueOnce(null); // deadline elapsed

        let caught: unknown;
        try {
          await service.searchStockSymbols('AAPL', {
            lane: 'priority',
            deadlineMs: 1000,
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ServiceUnavailableException);
        expect(
          (caught as ServiceUnavailableException).getResponse(),
        ).toMatchObject({ errorCode: 'FINNHUB_RATE_LIMITED_TIMEOUT' });
        expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
        expect(mockFinnhub.searchSymbols).not.toHaveBeenCalled();
      });
    });

    describe('name write-through', () => {
      it('seeds name=null for a blank Finnhub description; fill-if-null runs only for named rows', async () => {
        mockRedis.get.mockResolvedValueOnce(null);
        mockRateLimiter.tryConsume.mockReturnValueOnce(SLOT);
        mockFinnhub.searchSymbols.mockResolvedValueOnce([
          {
            symbol: 'AAPL',
            displaySymbol: 'AAPL',
            description: 'APPLE INC',
            type: 'Common Stock',
          },
          {
            symbol: 'NONAME',
            displaySymbol: 'NONAME',
            description: '   ',
            type: 'Common Stock',
          },
        ]);
        mockPrisma.exchange.findMany.mockResolvedValueOnce([US_EXCHANGE]);

        await service.searchStockSymbols('AAPL');

        const createCalls = mockPrisma.stockAsset.createMany.mock.calls as [
          {
            data: {
              canonicalSymbol: string;
              name: string | null;
              exchangeId: string;
              currency: string;
            }[];
          },
        ][];
        expect(createCalls[0][0].data).toEqual([
          {
            canonicalSymbol: 'AAPL',
            name: 'APPLE INC',
            exchangeId: 'ex-us',
            currency: 'USD',
          },
          {
            canonicalSymbol: 'NONAME',
            name: null,
            exchangeId: 'ex-us',
            currency: 'USD',
          },
        ]);
        // fill-if-null only fires for the row carrying a non-null name.
        expect(mockPrisma.stockAsset.updateMany).toHaveBeenCalledTimes(1);
        expect(mockPrisma.stockAsset.updateMany).toHaveBeenCalledWith({
          where: { canonicalSymbol: 'AAPL', name: null },
          data: { name: 'APPLE INC' },
        });
      });
    });
  });

  // ─── hydrateStockSearchCacheFromDb (boot hydration) ───────────────────────
  describe('hydrateStockSearchCacheFromDb', () => {
    const US_EXCHANGE = {
      id: 'ex-us',
      exchangeCode: 'US',
      name: 'US Exchanges',
      currency: 'USD',
    };

    it('cold start → warms exact-symbol entries (key = stock_search:{SYMBOL}, remaining TTL)', async () => {
      mockRedis.hasKeyMatching.mockResolvedValueOnce(false);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
        {
          canonicalSymbol: 'AAPL',
          name: 'Apple Inc.',
          updatedAt: new Date(Date.now() - 60_000), // 60s ago
          exchange: US_EXCHANGE,
        },
      ]);

      await service.hydrateStockSearchCacheFromDb();

      expect(mockRedis.hasKeyMatching).toHaveBeenCalledWith('stock_search:*');
      expect(mockRedis.setMany).toHaveBeenCalledTimes(1);
      const setManyCalls = mockRedis.setMany.mock.calls as [
        { key: string; value: string; ttlSeconds: number }[],
        { onlyIfAbsent?: boolean }?,
      ][];
      const entries = setManyCalls[0][0];
      // NX: hydration must not clobber an entry a live search wrote concurrently.
      expect(setManyCalls[0][1]).toEqual({ onlyIfAbsent: true });
      expect(entries).toHaveLength(1);
      expect(entries[0].key).toBe('stock_search:AAPL');
      const parsed = JSON.parse(entries[0].value) as {
        query: string;
        matches: unknown[];
      };
      expect(parsed).toEqual({
        query: 'AAPL',
        matches: [
          {
            canonicalSymbol: 'AAPL',
            displaySymbol: 'AAPL',
            description: 'Apple Inc.',
            exchange: US_EXCHANGE,
          },
        ],
      });
      // Remaining TTL for a 60s-old row: just under the full 24h, never over.
      expect(entries[0].ttlSeconds).toBeLessThanOrEqual(24 * 60 * 60);
      expect(entries[0].ttlSeconds).toBeGreaterThan(24 * 60 * 60 - 600);
    });

    it('skips entirely when the search cache is already warm', async () => {
      mockRedis.hasKeyMatching.mockResolvedValueOnce(true);

      await service.hydrateStockSearchCacheFromDb();

      expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
      expect(mockRedis.setMany).not.toHaveBeenCalled();
    });

    it('no-ops when Redis is unavailable (never touches the DB)', async () => {
      mockRedis.isAvailable = false;
      try {
        await service.hydrateStockSearchCacheFromDb();
        expect(mockRedis.hasKeyMatching).not.toHaveBeenCalled();
        expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
      } finally {
        mockRedis.isAvailable = true;
      }
    });

    it('queries only fresh rows that have a name + exchange, newest first', async () => {
      mockRedis.hasKeyMatching.mockResolvedValueOnce(false);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([]);

      await service.hydrateStockSearchCacheFromDb();

      const calls = mockPrisma.stockAsset.findMany.mock.calls as [
        {
          where: { updatedAt?: unknown; exchangeId?: unknown; name?: unknown };
          orderBy: Record<string, unknown>;
        },
      ][];
      const args = calls[0][0];
      expect(args.where).toMatchObject({
        exchangeId: { not: null },
        name: { not: null },
      });
      expect(args.where.updatedAt).toHaveProperty('gt');
      expect(args.orderBy).toEqual({ updatedAt: 'desc' });
      // No fresh rows → nothing written.
      expect(mockRedis.setMany).not.toHaveBeenCalled();
    });

    it('skips rows whose exchange FK is unresolved (defensive)', async () => {
      mockRedis.hasKeyMatching.mockResolvedValueOnce(false);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
        {
          canonicalSymbol: 'AAPL',
          name: 'Apple Inc.',
          updatedAt: new Date(),
          exchange: US_EXCHANGE,
        },
        {
          canonicalSymbol: 'GHOST',
          name: 'Ghost',
          updatedAt: new Date(),
          exchange: null,
        },
      ]);

      await service.hydrateStockSearchCacheFromDb();

      const setManyCalls = mockRedis.setMany.mock.calls as [
        { key: string }[],
      ][];
      const entries = setManyCalls[0][0];
      expect(entries.map((e) => e.key)).toEqual(['stock_search:AAPL']);
    });

    it('floors the remaining TTL at 60s for a row aged near the 24h boundary', async () => {
      mockRedis.hasKeyMatching.mockResolvedValueOnce(false);
      mockPrisma.stockAsset.findMany.mockResolvedValueOnce([
        {
          canonicalSymbol: 'AAPL',
          name: 'Apple Inc.',
          // ~24h − 30s old → remaining (ttl − age) ≈ 30 → floored to 60.
          updatedAt: new Date(Date.now() - (24 * 60 * 60 - 30) * 1000),
          exchange: US_EXCHANGE,
        },
      ]);

      await service.hydrateStockSearchCacheFromDb();

      const setManyCalls = mockRedis.setMany.mock.calls as [
        { ttlSeconds: number }[],
      ][];
      expect(setManyCalls[0][0][0].ttlSeconds).toBe(60);
    });

    it('onApplicationBootstrap defers hydration, then fires it after the delay', () => {
      jest.useFakeTimers();
      const spy = jest
        .spyOn(service, 'hydrateStockSearchCacheFromDb')
        .mockResolvedValue();
      try {
        service.onApplicationBootstrap();
        expect(spy).not.toHaveBeenCalled(); // deferred, not immediate
        jest.advanceTimersByTime(10_000);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
        jest.useRealTimers();
      }
    });
  });

  describe('getFXRates', () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it('passes an abort signal to the provider fetch (bounded, never hangs)', async () => {
      mockRedis.get.mockResolvedValue(null);
      fetchSpy.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ result: 'success', rates: { USD: 1, EUR: 0.5 } }),
      } as unknown as Response);

      await service.getFXRates('usd');

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://open.er-api.com/v6/latest/USD');
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('propagates a timeout abort as a thrown error (callers map to 503 / deferred tick)', async () => {
      mockRedis.get.mockResolvedValue(null);
      // What undici throws when AbortSignal.timeout fires.
      fetchSpy.mockRejectedValue(
        new DOMException('The operation timed out.', 'TimeoutError'),
      );

      await expect(service.getFXRates('USD')).rejects.toThrow(
        'The operation timed out.',
      );
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('backs off for as long as the pre-warm tick, so only ONE thing probes', async () => {
      // The tick bypasses the backoff and clears it on success, so it is THE
      // recovery probe. A shorter backoff would re-arm a doomed 10s fetch on a
      // user's critical path between ticks.
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.fxRate.findMany.mockResolvedValue([]);
      fetchSpy.mockRejectedValue(new Error('provider down'));

      await expect(service.getFXRates('USD')).rejects.toThrow();
      // Still backing off at just under the tick interval.
      jest
        .spyOn(Date, 'now')
        .mockReturnValue(Date.now() + FX_REFRESH_INTERVAL_MS - 5_000);
      await expect(service.getFXRates('USD')).rejects.toThrow(
        /backing off after a recent failure/,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      jest.spyOn(Date, 'now').mockRestore();
    });

    it('coalesces concurrent cold-cache callers into ONE provider fetch', async () => {
      mockRedis.get.mockResolvedValue(null);
      let release: (v: unknown) => void = () => {};
      fetchSpy.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );

      // One dashboard refresh calls /portfolio/nav and /positions/open
      // concurrently, and both need FX. Without coalescing a cold cache costs
      // two identical provider round-trips on two users' critical paths.
      const a = service.getFXRates('USD');
      const b = service.getFXRates('USD');
      await new Promise((r) => setImmediate(r));
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      release({
        ok: true,
        json: () => Promise.resolve({ result: 'success', rates: { EUR: 0.5 } }),
      } as unknown as Response);

      // Both callers still get the full result.
      expect((await a).base).toBe('USD');
      expect((await b).base).toBe('USD');
    });

    it('does not pin a failed fetch — the in-flight entry is released', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.fxRate.findMany.mockResolvedValue([]);
      fetchSpy.mockRejectedValueOnce(new Error('provider down'));

      await expect(service.getFXRates('USD')).rejects.toThrow('provider down');

      // A rejected promise left in the in-flight map would make every later
      // caller re-await the SAME failure forever. Proof that it was released:
      // the next caller gets the BACKOFF error (a fresh decision) rather than
      // the original 'provider down' rejection replayed from the map.
      await expect(service.getFXRates('USD')).rejects.toThrow(
        /backing off after a recent failure/,
      );

      // And a path that bypasses the backoff really does re-fetch, which it
      // could not do if the failed promise were still registered.
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ result: 'success', rates: { EUR: 0.5 } }),
      } as unknown as Response);
      await expect(service.refreshFXRates('USD')).resolves.toMatchObject({
        base: 'USD',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('getFXRates — last-known-good fallback', () => {
    let fetchSpy: jest.SpyInstance;

    // Minimal Decimal stand-in: the code only calls .toNumber().
    const dec = (n: number) => ({ toNumber: () => n });
    const MIN = 60 * 1000;
    // Older than the 15-min sustained-outage gate, inside the 24h bound.
    const SUSTAINED = () => new Date(Date.now() - 60 * MIN);

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
      mockRedis.get.mockResolvedValue(null);
      fetchSpy.mockRejectedValue(new Error('provider down'));
    });
    afterEach(() => fetchSpy.mockRestore());

    it('does NOT fall back unless the caller opts in (write paths stay loud)', async () => {
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: SUSTAINED(),
          providerAsOf: SUSTAINED(),
        },
      ]);

      // The recurring-FX generator and the /market/fx-rates proxy would bake a
      // stale rate into a persistent record, so `allowStale` is an explicit
      // lane rather than a default.
      await expect(service.getFXRates('USD')).rejects.toThrow('provider down');
      expect(mockPrisma.fxRate.findMany).not.toHaveBeenCalled();
    });

    it('serves last-known-good rates, flagged, when the caller opts in', async () => {
      const contacted = SUSTAINED();
      // The PROVIDER's publication time is a different, older quantity than
      // our fetch time — that is what the user is shown.
      const published = new Date(Date.now() - 20 * 60 * MIN);
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: contacted,
          providerAsOf: published,
        },
        {
          currency: 'JPY',
          rate: dec(0.0067),
          updatedAt: contacted,
          providerAsOf: published,
        },
      ]);

      const res = await service.getFXRates('USD', { allowStale: true });

      expect(res.stale).toBe(true);
      expect(res.asOf).toBe(published.toISOString());
      expect(res.asOf).not.toBe(contacted.toISOString());
      expect(res.rates.EUR).toBe(0.9);
      // Base is always 1 against itself.
      expect(res.rates.USD).toBe(1);
    });

    it('does NOT serve stale for a transient blip — only a sustained outage', async () => {
      // The provider was reachable 2 minutes ago. `RedisService.get` returns
      // null for a BROKEN Redis just as it does for an expired key, so
      // "cache missed" alone cannot tell a 15-minute outage from a blip; the
      // newest `updatedAt` is the durable record that can.
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: new Date(Date.now() - 2 * MIN),
          providerAsOf: new Date(Date.now() - 2 * MIN),
        },
      ]);

      await expect(
        service.getFXRates('USD', { allowStale: true }),
      ).rejects.toThrow('provider down');
    });

    it('reports an unknown vintage as null rather than inventing one', async () => {
      // Rows written before `providerAsOf` existed carry no such fact.
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: SUSTAINED(),
          providerAsOf: null,
        },
      ]);

      const res = await service.getFXRates('USD', { allowStale: true });
      expect(res.stale).toBe(true);
      expect(res.asOf).toBeNull();
    });

    it('drops the in-band 0 sentinel instead of valuing a currency at zero', async () => {
      // getFXRates encodes "provider omitted this currency" as 0. Carrying it
      // into NAV would value those holdings at exactly 0 — a fabricated zero
      // in the headline number (convention 14).
      const contacted = SUSTAINED();
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: contacted,
          providerAsOf: contacted,
        },
        {
          currency: 'ZWL',
          rate: dec(0),
          updatedAt: contacted,
          providerAsOf: contacted,
        },
      ]);

      const res = await service.getFXRates('USD', { allowStale: true });
      expect(res.rates.EUR).toBe(0.9);
      // Absent, not 0 — so requireFxRate fails loud rather than silently
      // valuing ZWL holdings at nothing.
      expect('ZWL' in res.rates).toBe(false);
    });

    it('excludes orphaned rows the provider stopped returning', async () => {
      // `syncFxRatesToDb` upserts and never deletes, so a dropped currency
      // keeps a frozen `updatedAt` forever. Left in, it would drag the
      // freshness check past 24h and silently disable the fallback for good.
      const contacted = SUSTAINED();
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: contacted,
          providerAsOf: contacted,
        },
        {
          currency: 'XXX',
          rate: dec(1.23),
          updatedAt: new Date(Date.now() - 400 * 24 * 60 * MIN),
          providerAsOf: null,
        },
      ]);

      const res = await service.getFXRates('USD', { allowStale: true });
      expect(res.stale).toBe(true);
      expect(res.rates.EUR).toBe(0.9);
      expect(res.rates.XXX).toBeUndefined();
    });

    it('refuses rates past the staleness bound — an honest gap beats a wrong NAV', async () => {
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: new Date(Date.now() - 25 * 60 * MIN), // 25h
          providerAsOf: new Date(Date.now() - 25 * 60 * MIN),
        },
      ]);

      await expect(
        service.getFXRates('USD', { allowStale: true }),
      ).rejects.toThrow('provider down');
    });

    it('surfaces the gap when there is no last-known-good at all', async () => {
      mockPrisma.fxRate.findMany.mockResolvedValue([]);
      await expect(
        service.getFXRates('USD', { allowStale: true }),
      ).rejects.toThrow('provider down');
    });

    it('a caller joining an in-flight failure still gets the fallback', async () => {
      mockPrisma.fxRate.findMany.mockResolvedValue([
        {
          currency: 'EUR',
          rate: dec(0.9),
          updatedAt: SUSTAINED(),
          providerAsOf: SUSTAINED(),
        },
      ]);
      let reject: (e: Error) => void = () => {};
      fetchSpy.mockReturnValue(
        new Promise((_res, rej) => {
          reject = rej;
        }),
      );

      // The second caller joins the shared promise. Returning that promise
      // directly would hand it the raw rejection just for arriving second.
      const first = service.getFXRates('USD', { allowStale: true });
      const second = service.getFXRates('USD', { allowStale: true });
      await new Promise((r) => setImmediate(r));
      reject(new Error('provider down'));

      expect((await first).stale).toBe(true);
      expect((await second).stale).toBe(true);
    });
  });

  describe('getFXRates — provider timestamp + degraded-path speed', () => {
    let fetchSpy: jest.SpyInstance;
    const MIN = 60 * 1000;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
      mockRedis.get.mockResolvedValue(null);
    });
    afterEach(() => fetchSpy.mockRestore());

    it("reports the PROVIDER's publication time, not our fetch time", async () => {
      // The open endpoint republishes ~daily, so a rate fetched now can be
      // ~24h old. Stamping `new Date()` would put a wrong time in front of the
      // user on a banner whose entire job is to state when the rate is from.
      const published = Math.floor((Date.now() - 20 * 60 * MIN) / 1000);
      fetchSpy.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            result: 'success',
            rates: { EUR: 2 },
            time_last_update_unix: published,
          }),
      } as unknown as Response);

      const res = await service.getFXRates('USD');
      expect(res.asOf).toBe(new Date(published * 1000).toISOString());
      expect(res.stale).toBe(false);
    });

    it('leaves asOf null when the provider omits its timestamp', async () => {
      fetchSpy.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ result: 'success', rates: { EUR: 2 } }),
      } as unknown as Response);

      expect((await service.getFXRates('USD')).asOf).toBeNull();
    });

    it('backs off after a failure instead of re-paying the timeout every request', async () => {
      // Single-flighting only collapses CONCURRENT callers. Without a backoff,
      // sequential refreshes during an outage each start a fresh doomed fetch
      // and the degraded path costs ~10s EVERY time.
      mockPrisma.fxRate.findMany.mockResolvedValue([]);
      fetchSpy.mockRejectedValue(new Error('provider down'));

      await expect(service.getFXRates('USD')).rejects.toThrow();
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      await expect(service.getFXRates('USD')).rejects.toThrow(
        /backing off after a recent failure/,
      );
      // No second provider call — that is the whole point.
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('the pre-warm tick bypasses the backoff, so recovery is still detected', async () => {
      mockPrisma.fxRate.findMany.mockResolvedValue([]);
      fetchSpy.mockRejectedValueOnce(new Error('provider down'));
      await expect(service.getFXRates('USD')).rejects.toThrow();

      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ result: 'success', rates: { EUR: 2 } }),
      } as unknown as Response);
      await expect(service.refreshFXRates('USD')).resolves.toMatchObject({
        base: 'USD',
      });

      // ...and a successful tick clears the backoff for the read path.
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ result: 'success', rates: { EUR: 2 } }),
      } as unknown as Response);
      await expect(service.getFXRates('USD')).resolves.toMatchObject({
        base: 'USD',
      });
    });
  });

  describe('getFXRates — legacy cache entries', () => {
    it('treats a pre-upgrade cache entry as unknown-vintage, not as a timestamp', async () => {
      // Every request for the first 15 minutes after a deploy hits this
      // branch: entries written before `asOf`/`stale` existed have neither.
      mockRedis.get.mockResolvedValue(
        JSON.stringify({ base: 'USD', rates: { EUR: 0.9 } }),
      );

      const res = await service.getFXRates('USD');
      expect(res.rates.EUR).toBe(0.9);
      expect(res.asOf).toBeNull();
      // Such an entry WAS written by a live fetch, so it is not "stale" —
      // claiming otherwise would cry wolf on every load after a deploy.
      expect(res.stale).toBe(false);
    });
  });

  describe('refreshFXRates (pre-warm path)', () => {
    let fetchSpy: jest.SpyInstance;

    beforeEach(() => {
      fetchSpy = jest.spyOn(global, 'fetch');
    });
    afterEach(() => fetchSpy.mockRestore());

    it('fetches even when the Redis key is still valid, and rewrites it', async () => {
      // The whole point of the pre-warm: going through getFXRates would find
      // the still-valid key, return early, and let it expire anyway. The
      // refresh has to rewrite the key to reset its TTL.
      mockRedis.get.mockResolvedValue(
        JSON.stringify({ base: 'USD', rates: { EUR: 0.9 } }),
      );
      fetchSpy.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ result: 'success', rates: { USD: 1, EUR: 0.5 } }),
      } as unknown as Response);

      await service.refreshFXRates('usd');

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'fx_rates:USD',
        expect.any(String),
        15 * 60,
      );
    });
  });
});
