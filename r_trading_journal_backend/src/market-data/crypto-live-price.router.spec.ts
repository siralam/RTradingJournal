import { Test, TestingModule } from '@nestjs/testing';
import { CryptoLivePriceRouter } from './crypto-live-price.router';
import { PrismaService } from '../prisma/prisma.service';
import {
  LIVE_CRYPTO_PRICE_PROVIDERS,
  LiveCryptoPriceProvider,
} from './providers/live-crypto-price-provider.interface';

const mockPrisma = {
  cryptoProviderMapping: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  cryptoAsset: {
    findMany: jest.fn(),
  },
};

type FakeProvider = LiveCryptoPriceProvider & { getBatchPrices: jest.Mock };

function fakeProvider(providerKey: string): FakeProvider {
  return {
    providerKey,
    getBatchPrices: jest.fn().mockResolvedValue({}),
  };
}

/** A fake fallback provider with the symbol-derived-default capability. */
function fakeDeriveProvider(providerKey: string): FakeProvider {
  return {
    ...fakeProvider(providerKey),
    deriveProviderAssetId: (symbol: string) =>
      symbol ? `${symbol.toUpperCase()}USDT` : null,
  };
}

async function makeRouter(
  providers: LiveCryptoPriceProvider[],
): Promise<CryptoLivePriceRouter> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      CryptoLivePriceRouter,
      { provide: PrismaService, useValue: mockPrisma },
      { provide: LIVE_CRYPTO_PRICE_PROVIDERS, useValue: providers },
    ],
  }).compile();
  return module.get(CryptoLivePriceRouter);
}

describe('CryptoLivePriceRouter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
    mockPrisma.cryptoProviderMapping.findFirst.mockResolvedValue(null);
    mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
  });

  describe('isLivePriceable — the shared create/import gate rule', () => {
    it('is true when some registered provider has a mapping for the asset', async () => {
      const router = await makeRouter([fakeProvider('alpha')]);
      mockPrisma.cryptoProviderMapping.findFirst.mockResolvedValue({
        id: 'map-1',
      });

      await expect(router.isLivePriceable('btc-id')).resolves.toBe(true);
      expect(mockPrisma.cryptoProviderMapping.findFirst).toHaveBeenCalledWith({
        where: { cryptoAssetId: 'btc-id', provider: { in: ['alpha'] } },
        select: { id: true },
      });
    });

    it('is false when no registered provider has a mapping', async () => {
      const router = await makeRouter([fakeProvider('alpha')]);

      await expect(router.isLivePriceable('xyz-id')).resolves.toBe(false);
    });
  });

  describe('fetchPrices — generic mapping-routed batch fetch', () => {
    it('returns empty without touching the DB for an empty id list', async () => {
      const router = await makeRouter([fakeProvider('alpha')]);

      await expect(router.fetchPrices([])).resolves.toEqual({
        prices: {},
        unmapped: [],
        failedProviders: [],
      });
      expect(mockPrisma.cryptoProviderMapping.findMany).not.toHaveBeenCalled();
    });

    it('fetches mapped assets in one provider batch and reports unmapped ones', async () => {
      const alpha = fakeProvider('alpha');
      const router = await makeRouter([alpha]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'a-btc',
        },
      ]);
      alpha.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: 1.2 },
      });

      const result = await router.fetchPrices(['btc-id', 'xyz-id']);

      expect(alpha.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'btc-id', providerAssetId: 'a-btc' },
      ]);
      expect(result.prices).toEqual({
        'btc-id': { price: 60000, change24h: 1.2 },
      });
      expect(result.unmapped).toEqual(['xyz-id']);
      expect(result.failedProviders).toEqual([]);
    });

    it('deduplicates input ids before resolving and fetching', async () => {
      const alpha = fakeProvider('alpha');
      const router = await makeRouter([alpha]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'a-btc',
        },
      ]);
      alpha.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: null },
      });

      await router.fetchPrices(['btc-id', 'btc-id']);

      expect(mockPrisma.cryptoProviderMapping.findMany).toHaveBeenCalledWith({
        where: {
          provider: { in: ['alpha'] },
          cryptoAssetId: { in: ['btc-id'] },
        },
        select: { cryptoAssetId: true, provider: true, providerAssetId: true },
      });
      expect(alpha.getBatchPrices).toHaveBeenCalledTimes(1);
      expect(alpha.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'btc-id', providerAssetId: 'a-btc' },
      ]);
    });

    it('does not call a lower-priority provider when the first one prices everything', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'a-btc',
        },
        { cryptoAssetId: 'btc-id', provider: 'beta', providerAssetId: 'b-btc' },
      ]);
      alpha.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: null },
      });

      const result = await router.fetchPrices(['btc-id']);

      expect(beta.getBatchPrices).not.toHaveBeenCalled();
      expect(result.prices['btc-id']).toEqual({
        price: 60000,
        change24h: null,
      });
    });

    it('routes an asset mapped only to a lower-priority provider directly to it', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'doge-id',
          provider: 'beta',
          providerAssetId: 'b-doge',
        },
      ]);
      beta.getBatchPrices.mockResolvedValue({
        'doge-id': { price: 0.1, change24h: null },
      });

      const result = await router.fetchPrices(['doge-id']);

      expect(alpha.getBatchPrices).not.toHaveBeenCalled();
      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'doge-id', providerAssetId: 'b-doge' },
      ]);
      expect(result.prices['doge-id']).toEqual({ price: 0.1, change24h: null });
    });

    it('falls through to the next mapped provider when a quote is omitted', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'a-btc',
        },
        {
          cryptoAssetId: 'eth-id',
          provider: 'alpha',
          providerAssetId: 'a-eth',
        },
        { cryptoAssetId: 'eth-id', provider: 'beta', providerAssetId: 'b-eth' },
      ]);
      // alpha prices btc but omits eth.
      alpha.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: null },
      });
      beta.getBatchPrices.mockResolvedValue({
        'eth-id': { price: 3000, change24h: -0.5 },
      });

      const result = await router.fetchPrices(['btc-id', 'eth-id']);

      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'eth-id', providerAssetId: 'b-eth' },
      ]);
      expect(result.prices).toEqual({
        'btc-id': { price: 60000, change24h: null },
        'eth-id': { price: 3000, change24h: -0.5 },
      });
      expect(result.failedProviders).toEqual([]);
    });

    it('falls through and reports the provider when its batch call throws', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'a-btc',
        },
        { cryptoAssetId: 'btc-id', provider: 'beta', providerAssetId: 'b-btc' },
        {
          cryptoAssetId: 'sol-id',
          provider: 'alpha',
          providerAssetId: 'a-sol',
        },
      ]);
      alpha.getBatchPrices.mockRejectedValue(new Error('alpha down: 429'));
      beta.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: null },
      });

      const result = await router.fetchPrices(['btc-id', 'sol-id']);

      expect(result.failedProviders).toEqual(['alpha']);
      // btc healed through beta; sol has no other mapping → absent, never 0.
      expect(result.prices).toEqual({
        'btc-id': { price: 60000, change24h: null },
      });
      expect(result.unmapped).toEqual([]);
    });

    it('never queries symbols when no registered provider derives ids', async () => {
      const alpha = fakeProvider('alpha');
      const router = await makeRouter([alpha]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);

      await router.fetchPrices(['xyz-id']);

      expect(mockPrisma.cryptoAsset.findMany).not.toHaveBeenCalled();
    });

    it('routes an entirely unmapped asset via a derive-capable provider instead of reporting it unmapped', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeDeriveProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'doge-id', symbol: 'DOGE' },
      ]);
      beta.getBatchPrices.mockResolvedValue({
        'doge-id': { price: 0.1, change24h: null },
      });

      const result = await router.fetchPrices(['doge-id']);

      expect(alpha.getBatchPrices).not.toHaveBeenCalled();
      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'doge-id', providerAssetId: 'DOGEUSDT' },
      ]);
      expect(result.prices['doge-id']).toEqual({ price: 0.1, change24h: null });
      expect(result.unmapped).toEqual([]);
    });

    it('prefers a mapping row over derivation and skips the symbol query when nothing needs deriving', async () => {
      const beta = fakeDeriveProvider('beta');
      const router = await makeRouter([beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'doge-id',
          provider: 'beta',
          providerAssetId: 'XDOGEBUSD',
        },
      ]);
      beta.getBatchPrices.mockResolvedValue({
        'doge-id': { price: 0.1, change24h: null },
      });

      await router.fetchPrices(['doge-id']);

      expect(mockPrisma.cryptoAsset.findMany).not.toHaveBeenCalled();
      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'doge-id', providerAssetId: 'XDOGEBUSD' },
      ]);
    });

    it('heals a primary-provider failure through a derive-capable fallback', async () => {
      const alpha = fakeProvider('alpha');
      const beta = fakeDeriveProvider('beta');
      const router = await makeRouter([alpha, beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          provider: 'alpha',
          providerAssetId: 'bitcoin',
        },
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'btc-id', symbol: 'BTC' },
      ]);
      alpha.getBatchPrices.mockRejectedValue(new Error('alpha down: 429'));
      beta.getBatchPrices.mockResolvedValue({
        'btc-id': { price: 60000, change24h: 1.2 },
      });

      const result = await router.fetchPrices(['btc-id']);

      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'btc-id', providerAssetId: 'BTCUSDT' },
      ]);
      expect(result.prices['btc-id']).toEqual({ price: 60000, change24h: 1.2 });
      expect(result.failedProviders).toEqual(['alpha']);
    });

    it('does not report an asset unmapped when its derived pair simply is not listed', async () => {
      const beta = fakeDeriveProvider('beta');
      const router = await makeRouter([beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'obscure-id', symbol: 'OBSCURE' },
      ]);
      // Provider was asked but does not list the derived pair → quote absent.
      beta.getBatchPrices.mockResolvedValue({});

      const result = await router.fetchPrices(['obscure-id']);

      expect(beta.getBatchPrices).toHaveBeenCalledWith([
        { cryptoAssetId: 'obscure-id', providerAssetId: 'OBSCUREUSDT' },
      ]);
      // Addressed-but-unlisted: absent from prices, NOT "unmapped".
      expect(result.prices).toEqual({});
      expect(result.unmapped).toEqual([]);
    });

    it('still reports an asset unmapped when derivation yields nothing for it', async () => {
      const beta = fakeDeriveProvider('beta');
      const router = await makeRouter([beta]);
      mockPrisma.cryptoProviderMapping.findMany.mockResolvedValue([]);
      // Asset row exists but with a blank symbol → derive returns null.
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'ghost-id', symbol: '' },
      ]);

      const result = await router.fetchPrices(['ghost-id']);

      expect(beta.getBatchPrices).not.toHaveBeenCalled();
      expect(result.unmapped).toEqual(['ghost-id']);
    });

    it('propagates a DB error instead of masking it as a provider failure', async () => {
      const alpha = fakeProvider('alpha');
      const router = await makeRouter([alpha]);
      mockPrisma.cryptoProviderMapping.findMany.mockRejectedValue(
        new Error('db not ready'),
      );

      await expect(router.fetchPrices(['btc-id'])).rejects.toThrow(
        'db not ready',
      );
      expect(alpha.getBatchPrices).not.toHaveBeenCalled();
    });
  });
});
