import { THROTTLER_NAMES } from '../common/throttler.config';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { BadRequestException } from '@nestjs/common';
import { MarketDataController } from './market-data.controller';
import type { MarketDataService } from './market-data.service';

// @nestjs/throttler's metadata keys (it does not export them).
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';
const THROTTLER_TTL = 'THROTTLER:TTL';

describe('MarketDataController — on-demand quote rate limit', () => {
  // Reading decorator metadata off the method references; they are never
  // invoked here, so the unbound-method concern does not apply.
  /* eslint-disable @typescript-eslint/unbound-method */
  const handlers = [
    ['stock', MarketDataController.prototype.getStockTicker],
    ['crypto', MarketDataController.prototype.getCryptoTicker],
  ] as const;
  /* eslint-enable @typescript-eslint/unbound-method */

  it.each(handlers)(
    'the %s quote route overrides every registered throttler',
    (_name, handler) => {
      // ThrottlerGuard drops an override that names an unregistered throttler
      // with no error, and a registered one left out keeps its global default
      // (5 per 15 min) — both would be wrong for a form lookup.
      const named = THROTTLER_NAMES.filter(
        (name) =>
          Reflect.getMetadata(THROTTLER_LIMIT + name, handler) !== undefined,
      );
      expect(named).toEqual(THROTTLER_NAMES);
    },
  );

  it.each(handlers)(
    'the %s quote route allows a form-sized budget',
    (_n, h) => {
      expect(Reflect.getMetadata(THROTTLER_LIMIT + 'short', h)).toBe(15);
      expect(Reflect.getMetadata(THROTTLER_TTL + 'short', h)).toBe(60 * 1000);
      expect(Reflect.getMetadata(THROTTLER_LIMIT + 'sustained', h)).toBe(90);
      expect(Reflect.getMetadata(THROTTLER_TTL + 'sustained', h)).toBe(
        15 * 60 * 1000,
      );
    },
  );

  it.each(handlers)(
    'the %s quote route is limited per user, after the auth guard',
    (_name, handler) => {
      const classGuards: unknown[] =
        (Reflect.getMetadata(
          '__guards__',
          MarketDataController,
        ) as unknown[]) ?? [];
      const methodGuards: unknown[] =
        (Reflect.getMetadata('__guards__', handler) as unknown[]) ?? [];
      expect(classGuards).toContain(JwtOrApiTokenGuard);
      expect(methodGuards).toContain(UserThrottlerGuard);
    },
  );
});

describe('MarketDataController — on-demand quote input', () => {
  const service = {
    getStockTickerData: jest.fn().mockResolvedValue({}),
    getCryptoTickerData: jest.fn().mockResolvedValue({}),
  };
  const controller = new MarketDataController(
    service as unknown as MarketDataService,
  );
  const ASSET_ID = '7ea7a47e-db32-4233-a301-2be73bc2911a';

  beforeEach(() => jest.clearAllMocks());

  it('upper-cases a stock symbol and passes it on', async () => {
    await controller.getStockTicker('novo b.co');
    expect(service.getStockTickerData).toHaveBeenCalledWith('NOVO B.CO');
  });

  it('refuses a stock symbol with a line break before any lookup', async () => {
    await expect(
      controller.getStockTicker('AAPL\nERROR fake'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.getStockTickerData).not.toHaveBeenCalled();
  });

  it('passes a crypto lookup with a real asset id on', async () => {
    await controller.getCryptoTicker('doge', ASSET_ID);
    expect(service.getCryptoTickerData).toHaveBeenCalledWith('DOGE', ASSET_ID);
  });

  it('refuses an asset id that is not one of our ids', async () => {
    // Asset ids are our own UUIDs (see the CryptoAsset comment in schema.prisma); anything else must not reach
    // Redis or the database.
    await expect(
      controller.getCryptoTicker('DOGE', 'price:STOCK:AAPL'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.getCryptoTickerData).not.toHaveBeenCalled();
  });

  it('leaves a missing asset id to the service, which has its own error', async () => {
    await controller.getCryptoTicker('DOGE', '');
    expect(service.getCryptoTickerData).toHaveBeenCalledWith('DOGE', '');
  });
});
