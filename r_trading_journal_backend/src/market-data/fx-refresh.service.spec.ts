import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  FxRefreshService,
  FX_REFRESH_INTERVAL_MS,
  FX_TTL_SAFETY_FACTOR,
} from './fx-refresh.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from './market-data.service';

const mockPrisma = {
  $queryRaw: jest.fn(),
};

const mockMarketData = {
  refreshFXRates: jest.fn(),
  isPriceCacheAvailable: true,
};

describe('FxRefreshService', () => {
  let service: FxRefreshService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMarketData.isPriceCacheAvailable = true;
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FxRefreshService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MarketDataService, useValue: mockMarketData },
      ],
    }).compile();

    service = module.get<FxRefreshService>(FxRefreshService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('refreshes only the base currencies actually in use', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { currency: 'USD' },
      { currency: 'HKD' },
    ]);
    mockMarketData.refreshFXRates.mockResolvedValue({ base: 'X', rates: {} });

    await service.tick();

    // Not all of SUPPORTED_CURRENCIES — warming nine when two are held would
    // be seven pointless provider calls per tick.
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledTimes(2);
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledWith('USD');
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledWith('HKD');
    // DB-side DISTINCT: Prisma's `distinct` option filters in memory, which
    // would scan every portfolio row every tick to produce ~9 strings.
    expect(mockPrisma.$queryRaw).toHaveBeenCalled();
  });

  it('does not call the provider when no portfolio exists yet', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);
    await service.tick();
    expect(mockMarketData.refreshFXRates).not.toHaveBeenCalled();
  });

  it('keeps refreshing the rest when one currency fails', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([
      { currency: 'USD' },
      { currency: 'HKD' },
      { currency: 'JPY' },
    ]);
    mockMarketData.refreshFXRates.mockImplementation((base: string) =>
      base === 'HKD'
        ? Promise.reject(new Error('provider 503'))
        : Promise.resolve({ base, rates: {} }),
    );

    // One bad currency must not abort the tick — and must not throw, or the
    // @Interval would surface an unhandled rejection.
    await expect(service.tick()).resolves.toBeUndefined();
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledTimes(3);
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledWith('JPY');
  });

  it('stays inside the cache TTL by a safe margin (the whole mechanism)', () => {
    // Refreshing near the TTL would let ONE failed tick hand the next
    // dashboard load a cold cache — the exact latency cliff this removes.
    expect(FX_REFRESH_INTERVAL_MS * FX_TTL_SAFETY_FACTOR).toBeLessThanOrEqual(
      MarketDataService.FX_RATES_TTL * 1000,
    );
  });

  it('reports, instead of claiming success, when Redis cannot be warmed', async () => {
    // RedisService.set swallows its errors, so without this the tick would log
    // "refreshed 2/2" while writing no key at all.
    mockMarketData.isPriceCacheAvailable = false;
    mockPrisma.$queryRaw.mockResolvedValue([{ currency: 'USD' }]);

    await service.tick();

    expect(mockMarketData.refreshFXRates).not.toHaveBeenCalled();
  });

  it('never throws when the portfolio lookup itself fails', async () => {
    mockPrisma.$queryRaw.mockRejectedValue(new Error('db down'));
    await expect(service.tick()).resolves.toBeUndefined();
    expect(mockMarketData.refreshFXRates).not.toHaveBeenCalled();
  });

  it('skips a tick while the previous one is still running', async () => {
    mockPrisma.$queryRaw.mockResolvedValue([{ currency: 'USD' }]);
    let release: () => void = () => {};
    mockMarketData.refreshFXRates.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    const first = service.tick();
    // Let the first tick get past its portfolio lookup and into the provider
    // call, so the assertion below measures the guard and not the scheduling.
    await new Promise((r) => setImmediate(r));
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledTimes(1);

    // A slow provider must not let ticks pile up on each other.
    await service.tick();
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledTimes(1);

    release();
    await first;

    // ...and the guard clears afterwards, so the next tick proceeds.
    mockMarketData.refreshFXRates.mockResolvedValue(undefined);
    await service.tick();
    expect(mockMarketData.refreshFXRates).toHaveBeenCalledTimes(2);
  });
});
