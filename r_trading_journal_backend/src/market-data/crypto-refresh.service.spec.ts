import { Test, TestingModule } from '@nestjs/testing';
import { CryptoRefreshService } from './crypto-refresh.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';

const mockPrisma = {
  position: {
    findMany: jest.fn(),
  },
  cryptoAsset: {
    findMany: jest.fn(),
  },
  cryptoProviderMapping: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
};

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
};

const mockCoingecko = {
  getBatchPrices: jest.fn(),
};

describe('CryptoRefreshService', () => {
  let service: CryptoRefreshService;

  beforeEach(async () => {
    jest.clearAllMocks();

    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
    mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);
    mockCoingecko.getBatchPrices.mockResolvedValue({});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CryptoRefreshService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: CoinGeckoProvider, useValue: mockCoingecko },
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
    it('fetches all uncached assets in one batched provider call and writes each with the 7-day safety TTL', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
        { cryptoAssetId: 'eth-id', providerAssetId: 'ethereum' },
      ]);
      mockCoingecko.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: 1.2 },
        'eth-id': { price: 3000, change24h: null },
      });

      await service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        { ticker: 'ETH', cryptoAssetId: 'eth-id' },
      ]);

      expect(mockCoingecko.getBatchPrices).toHaveBeenCalledTimes(1);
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

      expect(mockCoingecko.getBatchPrices).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('warns and skips an asset with no provider mapping without throwing', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);

      await expect(
        service.primeCacheForAssets([
          { ticker: 'XYZ', cryptoAssetId: 'xyz-id' },
        ]),
      ).resolves.toBeUndefined();

      expect(mockCoingecko.getBatchPrices).not.toHaveBeenCalled();
    });

    it('never rejects on a provider error', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
      ]);
      mockCoingecko.getBatchPrices.mockRejectedValue(
        new Error('CoinGecko API error: 429'),
      );

      await expect(
        service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]),
      ).resolves.toBeUndefined();
    });

    it('coalesces a concurrent prime for the same asset into one provider call', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
      ]);
      let resolveFetch!: (
        v: Record<string, { price: number; change24h: number | null }>,
      ) => void;
      mockCoingecko.getBatchPrices.mockReturnValue(
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
      );

      const p1 = service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
      ]);
      // Let p1 pass its Redis check and reach the in-flight provider fetch
      // before the second caller arrives.
      await new Promise<void>((resolve) => process.nextTick(resolve));
      const p2 = service.primeCacheForAssets([
        { ticker: 'BTC', cryptoAssetId: 'btc-id' },
      ]);

      resolveFetch({ 'btc-id': { price: 60000, change24h: null } });
      await Promise.all([p1, p2]);

      expect(mockCoingecko.getBatchPrices).toHaveBeenCalledTimes(1);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });

    it('pauses self-heal fetches for the cooldown after a failed prime, then resumes', async () => {
      jest.useFakeTimers();
      try {
        mockRedis.get.mockResolvedValue(null);
        mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
          { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
        ]);
        mockCoingecko.getBatchPrices.mockRejectedValueOnce(
          new Error('CoinGecko API error: 429'),
        );

        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockCoingecko.getBatchPrices).toHaveBeenCalledTimes(1);

        // Within the cooldown: doomed re-fires are suppressed entirely.
        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockCoingecko.getBatchPrices).toHaveBeenCalledTimes(1);

        // After the cooldown elapses the self-heal fetches again.
        jest.setSystemTime(Date.now() + 60_001);
        mockCoingecko.getBatchPrices.mockResolvedValue({
          'btc-id': { price: 60000, change24h: null },
        });
        await service.primeCacheForAssets([
          { ticker: 'BTC', cryptoAssetId: 'btc-id' },
        ]);
        expect(mockCoingecko.getBatchPrices).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('primeCacheForAsset delegates to the batch path (position-create parity)', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
      ]);
      mockCoingecko.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: 1.2 },
      });

      await service.primeCacheForAsset('BTC', 'btc-id');

      expect(mockCoingecko.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'btc-id', providerAssetId: 'bitcoin' },
      ]);
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
    });
  });

  describe('tick — internal error handling', () => {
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
});
