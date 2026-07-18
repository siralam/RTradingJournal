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
