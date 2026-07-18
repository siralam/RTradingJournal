import { Test, TestingModule } from '@nestjs/testing';
import { CryptoAssetRefreshService } from './crypto-asset-refresh.service';
import { CoinGeckoProvider } from './providers/coingecko.provider';

const mockCoingecko = {
  refreshRankedCryptoAssetList: jest.fn(),
};

describe('CryptoAssetRefreshService', () => {
  let service: CryptoAssetRefreshService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockCoingecko.refreshRankedCryptoAssetList.mockResolvedValue(0);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CryptoAssetRefreshService,
        { provide: CoinGeckoProvider, useValue: mockCoingecko },
      ],
    }).compile();

    service = module.get<CryptoAssetRefreshService>(CryptoAssetRefreshService);
  });

  describe('onModuleInit — deferred fire-and-forget first run', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('does not run the initial refresh synchronously during bootstrap', () => {
      jest.useFakeTimers();
      const refreshSpy = jest.spyOn(service, 'refresh').mockResolvedValue();

      service.onModuleInit();

      expect(refreshSpy).not.toHaveBeenCalled();
    });

    it('runs the initial refresh after the first-run delay elapses', () => {
      jest.useFakeTimers();
      const refreshSpy = jest.spyOn(service, 'refresh').mockResolvedValue();

      service.onModuleInit();

      // Staggered after CryptoRefreshService's 30s first price tick — the two
      // share the CoinGecko quota, so the ranked sync must not fire with it.
      jest.advanceTimersByTime(30_000);
      expect(refreshSpy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(60_000);
      expect(refreshSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('refresh — internal error handling', () => {
    it('swallows a transient provider error instead of rejecting', async () => {
      mockCoingecko.refreshRankedCryptoAssetList.mockRejectedValue(
        new Error('coingecko 429'),
      );

      await expect(service.refresh()).resolves.toBeUndefined();
    });

    it('releases the isProcessing lock after an error so the next refresh runs', async () => {
      mockCoingecko.refreshRankedCryptoAssetList
        .mockRejectedValueOnce(new Error('coingecko 429'))
        .mockResolvedValue(5);

      await service.refresh();
      await service.refresh();

      expect(mockCoingecko.refreshRankedCryptoAssetList).toHaveBeenCalledTimes(
        2,
      );
    });
  });
});
