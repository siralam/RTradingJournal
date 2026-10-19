import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CryptoRefreshService } from './crypto-refresh.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  CryptoLivePriceRouter,
  LiveCryptoPriceResult,
} from './crypto-live-price.router';

const mockPrisma = {
  position: {
    findMany: jest.fn(),
  },
  cryptoAsset: {
    findMany: jest.fn(),
  },
};

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
};

const mockRouter = {
  fetchPrices: jest.fn(),
};

function routed(overrides: Partial<LiveCryptoPriceResult> = {}) {
  return {
    prices: {},
    unmapped: [],
    failedProviders: [],
    ...overrides,
  } satisfies LiveCryptoPriceResult;
}

describe('CryptoRefreshService', () => {
  let service: CryptoRefreshService;

  beforeEach(async () => {
    jest.clearAllMocks();

    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);
    mockRouter.fetchPrices.mockResolvedValue(routed());

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CryptoRefreshService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: CryptoLivePriceRouter, useValue: mockRouter },
      ],
    }).compile();

    service = module.get<CryptoRefreshService>(CryptoRefreshService);
  });

  describe('onModuleInit — deferred fire-and-forget first run', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not run the initial tick synchronously during bootstrap', () => {
      jest.useFakeTimers();
      const tickSpy = jest.spyOn(service, 'tick').mockResolvedValue();

      service.onModuleInit();

      expect(tickSpy).not.toHaveBeenCalled();
    });

    it('runs the initial tick after the first-run delay elapses', () => {
      jest.useFakeTimers();
      const tickSpy = jest.spyOn(service, 'tick').mockResolvedValue();

      service.onModuleInit();
      jest.advanceTimersByTime(30_000);

      expect(tickSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('primeCacheForAssets — batched read-path self-heal', () => {
    it('fetches all uncached assets in one routed batch and writes each with the 7-day safety TTL', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({
          prices: {
            'btc-id': { price: 60000, change24h: 1.2 },
            'eth-id': { price: 3000, change24h: null },
          },
        }),
      );

      await service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        { ticker: 'ETH', cryptoAssetId: 'eth-id' },
      ]);

      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);
      expect(mockRouter.fetchPrices).toHaveBeenCalledWith(['btc-id', 'eth-id']);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:CRYPTO:btc-id',
        expect.stringContaining('"price":60000'),
        604800, // 7 days — orphan-reap safety TTL, mirrors the stock contract
      );
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:CRYPTO:eth-id',
        expect.stringContaining('"price":3000'),
        604800,
      );
    });

    it('skips assets already warm in Redis', async () => {
      mockRedis.get.mockResolvedValue(JSON.stringify({ price: 60000 }));

      await service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
      ]);

      expect(mockRouter.fetchPrices).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('warns and skips an asset with no provider mapping without throwing', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ unmapped: ['xyz-id'] }),
      );

      await expect(
        service.primeCacheForAssets([
          { ticker: 'XYZ', cryptoAssetId: 'xyz-id' },
        ]),
      ).resolves.toBeUndefined();

      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('never rejects when the routed fetch itself throws (e.g. DB error)', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRouter.fetchPrices.mockRejectedValue(new Error('db not ready'));

      await expect(
        service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]),
      ).resolves.toBeUndefined();
    });

    it('coalesces a concurrent prime for the same asset into one routed fetch', async () => {
      mockRedis.get.mockResolvedValue(null);
      let resolveFetch!: (v: LiveCryptoPriceResult) => void;
      mockRouter.fetchPrices.mockReturnValue(
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
      );

      const p1 = service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
      ]);
      // Let p1 pass its Redis check and reach the in-flight routed fetch
      // before the second caller arrives.
      await new Promise<void>((resolve) => process.nextTick(resolve));
      const p2 = service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
      ]);

      resolveFetch(
        routed({ prices: { 'btc-id': { price: 60000, change24h: null } } }),
      );
      await Promise.all([p1, p2]);

      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });

    it('pauses self-heal fetches for the cooldown after a provider failure, then resumes', async () => {
      jest.useFakeTimers();
      try {
        mockRedis.get.mockResolvedValue(null);
        // A downed provider surfaces as failedProviders, not a rejection.
        mockRouter.fetchPrices.mockResolvedValueOnce(
          routed({ failedProviders: ['coingecko'] }),
        );

        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);

        // Within the cooldown: doomed re-fires are suppressed entirely.
        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);

        // After the cooldown elapses the self-heal fetches again.
        jest.setSystemTime(Date.now() + 60_001);
        mockRouter.fetchPrices.mockResolvedValue(
          routed({ prices: { 'btc-id': { price: 60000, change24h: null } } }),
        );
        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('primeCacheForAsset delegates to the batch path (position-create parity)', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'btc-id': { price: 60000, change24h: 1.2 } } }),
      );

      await service.primeCacheForAsset('BTC', 'btc-id');

      expect(mockRouter.fetchPrices).toHaveBeenCalledWith(['btc-id']);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });
  });

  describe('tick — routed refresh', () => {
    it('writes routed quotes for held assets and skips assets without one', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        { ticker: 'XYZ', cryptoAssetId: 'xyz-id' },
      ]);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({
          prices: { 'btc-id': { price: 60000, change24h: 1.2 } },
          unmapped: ['xyz-id'],
        }),
      );

      await service.tick();

      expect(mockRouter.fetchPrices).toHaveBeenCalledWith(['btc-id', 'xyz-id']);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'price:CRYPTO:btc-id',
        expect.stringContaining('"price":60000'),
        604800,
      );
    });

    it('unions the crypto benchmarks into the refresh set', async () => {
      mockPrisma.position.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'btc-id', symbol: 'BTC' },
        { id: 'eth-id', symbol: 'ETH' },
      ]);

      await service.tick();

      expect(mockRouter.fetchPrices).toHaveBeenCalledWith(['btc-id', 'eth-id']);
    });

    it('logs a provider outage during the scheduled refresh at ERROR level', async () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      try {
        mockPrisma.position.findMany.mockResolvedValue([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        mockRouter.fetchPrices.mockResolvedValue(
          routed({ failedProviders: ['coingecko'] }),
        );

        await service.tick();

        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('coingecko'),
        );
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('swallows a transient DB error from asset discovery instead of rejecting', async () => {
      mockPrisma.position.findMany.mockRejectedValue(new Error('db not ready'));

      await expect(service.tick()).resolves.toBeUndefined();
    });

    it('releases the isProcessing lock after an error so the next tick runs', async () => {
      mockPrisma.position.findMany
        .mockRejectedValueOnce(new Error('db not ready'))
        .mockResolvedValue([]);

      await service.tick();
      await service.tick();

      expect(mockPrisma.position.findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('fetchQuoteOnDemand (ADR-83)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('returns the routed quote and never writes the shared live cache', async () => {
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'asset-1': { price: 0.42, change24h: 1.5 } } }),
      );

      const quote = await service.fetchQuoteOnDemand('asset-1');

      expect(quote).toEqual({ price: 0.42, change24h: 1.5 });
      expect(mockRouter.fetchPrices).toHaveBeenCalledWith(['asset-1']);
      // Nothing refreshes an asset nobody holds, so a record written there
      // would be served as a live price for up to 7 days.
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('asks the providers even when the shared cache holds a record', async () => {
      mockRedis.get.mockResolvedValue(JSON.stringify({ price: 1 }));
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'asset-1': { price: 2, change24h: null } } }),
      );

      expect(await service.fetchQuoteOnDemand('asset-1')).toEqual({
        price: 2,
        change24h: null,
      });
    });

    it('returns null when no provider priced the asset', async () => {
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ unmapped: ['asset-1'] }),
      );

      expect(await service.fetchQuoteOnDemand('asset-1')).toBeNull();
    });

    it('returns null instead of throwing when the lookup itself fails', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      mockRouter.fetchPrices.mockRejectedValue(new Error('db down'));

      expect(await service.fetchQuoteOnDemand('asset-1')).toBeNull();
    });

    it('pauses further fetches after a provider failure, then resumes', async () => {
      jest.useFakeTimers();
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ failedProviders: ['coingecko'] }),
      );

      expect(await service.fetchQuoteOnDemand('asset-1')).toBeNull();
      // Cooling down: asking again must not spend provider quota.
      expect(await service.fetchQuoteOnDemand('asset-1')).toBeNull();
      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);

      // Another asset is not paused: a second provider may price it fine.
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'asset-2': { price: 3, change24h: null } } }),
      );
      expect(await service.fetchQuoteOnDemand('asset-2')).not.toBeNull();

      jest.advanceTimersByTime(61_000);
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'asset-1': { price: 3, change24h: null } } }),
      );
      expect(await service.fetchQuoteOnDemand('asset-1')).toEqual({
        price: 3,
        change24h: null,
      });
    });

    it('does not pause when a fallback provider priced the asset', async () => {
      jest.useFakeTimers();
      mockRouter.fetchPrices.mockResolvedValue(
        routed({
          prices: { 'asset-1': { price: 5, change24h: null } },
          failedProviders: ['coingecko'],
        }),
      );

      expect(await service.fetchQuoteOnDemand('asset-1')).not.toBeNull();
      expect(await service.fetchQuoteOnDemand('asset-1')).not.toBeNull();
      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(2);
    });

    it('keeps its pause apart from the read-path self-heal', async () => {
      jest.useFakeTimers();
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      // A failed on-demand lookup...
      mockRouter.fetchPrices.mockResolvedValueOnce(
        routed({ failedProviders: ['coingecko'] }),
      );
      await service.fetchQuoteOnDemand('asset-1');

      // ...must not stop the self-heal the dashboard depends on.
      mockRouter.fetchPrices.mockResolvedValueOnce(
        routed({ failedProviders: ['coingecko'] }),
      );
      await service.primeCacheForAsset('BTC', 'asset-btc');
      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(2);

      // The on-demand pause of that asset is still running.
      expect(await service.fetchQuoteOnDemand('asset-1')).toBeNull();
      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(2);
    });

    it('is not paused by a failed self-heal', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      mockRouter.fetchPrices.mockResolvedValueOnce(
        routed({ failedProviders: ['coingecko'] }),
      );
      await service.primeCacheForAsset('BTC', 'asset-btc');

      mockRouter.fetchPrices.mockResolvedValueOnce(
        routed({ prices: { 'asset-1': { price: 5, change24h: null } } }),
      );
      expect(await service.fetchQuoteOnDemand('asset-1')).toEqual({
        price: 5,
        change24h: null,
      });
    });

    it('shares one fetch between concurrent lookups of an asset', async () => {
      mockRouter.fetchPrices.mockResolvedValue(
        routed({ prices: { 'asset-1': { price: 5, change24h: null } } }),
      );

      await Promise.all([
        service.fetchQuoteOnDemand('asset-1'),
        service.fetchQuoteOnDemand('asset-1'),
      ]);

      expect(mockRouter.fetchPrices).toHaveBeenCalledTimes(1);
    });
  });
});
