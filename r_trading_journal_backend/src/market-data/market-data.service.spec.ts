import { Test, TestingModule } from '@nestjs/testing';
import { ServiceUnavailableException } from '@nestjs/common';
import { MarketDataService } from './market-data.service';
import { RedisService } from '../redis/redis.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { CoinGeckoProvider } from './providers/coingecko.provider';

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  isAvailable: true,
};

const mockFinnhub = {
  isConfigured: true,
  getQuote: jest.fn(),
  getSymbolInfo: jest.fn(),
  getHistoricalData: jest.fn(),
};

const mockCoingecko = {
  getPrice: jest.fn(),
  getBatchPrices: jest.fn(),
};

function makeCachedEntry(price: number, assetType = 'STOCK', ticker = 'AAPL') {
  return JSON.stringify({ ticker, assetType, price, updatedAt: new Date().toISOString() });
}

describe('MarketDataService', () => {
  let service: MarketDataService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MarketDataService,
        { provide: RedisService, useValue: mockRedis },
        { provide: FinnhubProvider, useValue: mockFinnhub },
        { provide: CoinGeckoProvider, useValue: mockCoingecko },
      ],
    }).compile();

    service = module.get<MarketDataService>(MarketDataService);
  });

  // ─── getBatchPrices ──────────────────────────────────────────────────────────

  describe('getBatchPrices', () => {
    describe('fast path — all prices in Redis', () => {
      it('returns prices for all tickers when all are cached', async () => {
        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL'))
          .mockResolvedValueOnce(makeCachedEntry(420.3, 'STOCK', 'MSFT'));

        const result = await service.getBatchPrices([
          { assetType: 'STOCK', ticker: 'AAPL' },
          { assetType: 'STOCK', ticker: 'MSFT' },
        ]);

        expect(result).toEqual({ AAPL: 185.5, MSFT: 420.3 });
      });

      it('uses the correct Redis key format for each asset type', async () => {
        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL'))
          .mockResolvedValueOnce(makeCachedEntry(95000, 'CRYPTO', 'BTC'));

        await service.getBatchPrices([
          { assetType: 'STOCK', ticker: 'AAPL' },
          { assetType: 'CRYPTO', ticker: 'BTC' },
        ]);

        expect(mockRedis.get).toHaveBeenCalledWith('price:STOCK:AAPL');
        expect(mockRedis.get).toHaveBeenCalledWith('price:CRYPTO:BTC');
      });

      it('returns empty object when tickers array is empty', async () => {
        const result = await service.getBatchPrices([]);
        expect(result).toEqual({});
        expect(mockRedis.get).not.toHaveBeenCalled();
      });

      it('omits tickers with null price in the cached payload', async () => {
        mockRedis.get.mockResolvedValueOnce(
          JSON.stringify({ ticker: 'AAPL', price: null }),
        );

        const result = await service.getBatchPrices([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(result).toEqual({});
      });
    });

    describe('default timeoutMs=0 — silent omit on miss (backward compat)', () => {
      it('silently omits tickers missing from Redis when no timeout is set', async () => {
        mockRedis.get.mockResolvedValue(null);

        const result = await service.getBatchPrices([
          { assetType: 'STOCK', ticker: 'AAPL' },
        ]);

        expect(result).toEqual({});
      });

      it('does not throw for missing tickers when timeoutMs=0', async () => {
        mockRedis.get.mockResolvedValue(null);

        await expect(
          service.getBatchPrices([{ assetType: 'STOCK', ticker: 'AAPL' }], 0),
        ).resolves.toEqual({});
      });
    });

    describe('polling path — ticker appears in Redis during polling', () => {
      it('returns the price once it appears in Redis during polling', async () => {
        jest.useFakeTimers();

        // First pass: miss. Second pass (after poll): hit.
        mockRedis.get
          .mockResolvedValueOnce(null) // first pass
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL')); // poll hit

        const resultPromise = service.getBatchPrices(
          [{ assetType: 'STOCK', ticker: 'AAPL' }],
          5_000,
        );

        // Advance past the 500ms polling interval
        await jest.advanceTimersByTimeAsync(500);

        const result = await resultPromise;
        expect(result).toEqual({ AAPL: 185.5 });

        jest.useRealTimers();
      });

      it('resolves correctly when some tickers are cached immediately and others appear during polling', async () => {
        jest.useFakeTimers();

        mockRedis.get
          .mockResolvedValueOnce(makeCachedEntry(185.5, 'STOCK', 'AAPL')) // AAPL: first pass hit
          .mockResolvedValueOnce(null) // MSFT: first pass miss
          .mockResolvedValueOnce(makeCachedEntry(420.3, 'STOCK', 'MSFT')); // MSFT: poll hit

        const resultPromise = service.getBatchPrices(
          [
            { assetType: 'STOCK', ticker: 'AAPL' },
            { assetType: 'STOCK', ticker: 'MSFT' },
          ],
          5_000,
        );

        await jest.advanceTimersByTimeAsync(500);

        const result = await resultPromise;
        expect(result).toEqual({ AAPL: 185.5, MSFT: 420.3 });

        jest.useRealTimers();
      });
    });

    describe('timeout — throws PRICE_DATA_UNAVAILABLE after deadline', () => {
      it('throws ServiceUnavailableException with PRICE_DATA_UNAVAILABLE when ticker never appears', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null); // always a miss

        // Attach the rejection handler BEFORE advancing timers to prevent unhandled rejection
        const assertion = expect(
          service.getBatchPrices([{ assetType: 'STOCK', ticker: 'AAPL' }], 1_000),
        ).rejects.toThrow(ServiceUnavailableException);

        await jest.advanceTimersByTimeAsync(1_500);
        await assertion;

        jest.useRealTimers();
      });

      it('includes the missing ticker names and PRICE_DATA_UNAVAILABLE errorCode in the exception', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null);

        let caughtError: unknown;
        const callPromise = service.getBatchPrices(
          [
            { assetType: 'STOCK', ticker: 'AAPL' },
            { assetType: 'CRYPTO', ticker: 'BTC' },
          ],
          1_000,
        );
        // Attach handler before advancing to prevent unhandled rejection
        callPromise.catch((err) => { caughtError = err; });

        await jest.advanceTimersByTimeAsync(1_500);
        // Allow the catch handler to run
        await Promise.resolve();

        expect(caughtError).toBeInstanceOf(ServiceUnavailableException);
        const response = (caughtError as ServiceUnavailableException).getResponse() as any;
        expect(response.errorCode).toBe('PRICE_DATA_UNAVAILABLE');
        expect(response.tickers).toContain('AAPL');
        expect(response.tickers).toContain('BTC');

        jest.useRealTimers();
      });

      it('applies the same timeout logic to CRYPTO tickers, not just STOCK', async () => {
        jest.useFakeTimers();

        mockRedis.get.mockResolvedValue(null);

        const assertion = expect(
          service.getBatchPrices([{ assetType: 'CRYPTO', ticker: 'BTC' }], 1_000),
        ).rejects.toThrow(ServiceUnavailableException);

        await jest.advanceTimersByTimeAsync(1_500);
        await assertion;

        jest.useRealTimers();
      });
    });
  });
});
