import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PositionsService } from './positions.service';
import { PortfolioService } from '../portfolio/portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  StockRefreshService,
  PrimeCacheOutcome,
} from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { CryptoLivePriceRouter } from '../market-data/crypto-live-price.router';
import { StockAssetService } from '../market-data/stock-asset.service';
import { InvalidStockSymbolError } from '../market-data/errors/invalid-stock-symbol.error';
import { BackfillService } from '../historical-data/backfill.service';
import { AssetType, CreatePositionDto } from './dto/create-position.dto';
import { UpdatePositionDto } from './dto/update-position.dto';
import { Decimal } from '../common/decimal';

/**
 * PositionsService specs cover create-time validation + cache-priming
 * branches. The findAll tests that previously delegated through
 * `portfolio.aggregate` were dropped — Step C replaces /positions with
 * /positions/open and /positions/closed, each with its own dedicated specs.
 * The dropped findAll intentions (delegation, decimal serialization,
 * ordering, pagination, case-insensitive search) are covered by the specs
 * of those two endpoints.
 */

const mockPrisma = {
  position: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
    count: jest.fn(),
  },
  exchange: {
    findUnique: jest.fn(),
  },
  cryptoAsset: {
    findUnique: jest.fn(),
  },
  transaction: {
    findFirst: jest.fn(),
  },
  // The real `evictNavSnapshotsFrom` runs against this same mock as the tx
  // (same pattern as nav-fact-eviction.listener.spec): lock + watermark via
  // `$executeRaw`, row eviction via `navSnapshot.deleteMany`.
  navSnapshot: {
    deleteMany: jest.fn(),
  },
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
};

const US_EXCHANGE_ROW = {
  id: 'ex-us',
  exchangeCode: 'US',
  name: 'US Exchanges',
  currency: 'USD',
};

const mockStockRefresh = {
  checkListingForNewPosition: jest.fn(),
  cacheQuoteForNewPosition: jest.fn().mockResolvedValue(undefined),
};

const mockCryptoRefresh = {
  primeCacheForAsset: jest.fn().mockResolvedValue(undefined),
};

const mockCryptoLivePrices = {
  isLivePriceable: jest.fn(),
};

const mockStockAsset = {
  registerFromPosition: jest.fn().mockResolvedValue(undefined),
};

const mockPortfolio = {
  getDefaultPortfolioId: jest.fn().mockResolvedValue('portfolio-1'),
};

const mockBackfillService = {
  primeKey: jest.fn(),
};

function makeCreateDto(
  overrides: Record<string, unknown> = {},
): CreatePositionDto {
  const isStock = (overrides.assetType ?? AssetType.STOCK) === AssetType.STOCK;
  const base: Record<string, unknown> = {
    ticker: 'AAPL',
    assetType: AssetType.STOCK,
    currency: 'USD',
    entryDate: '2026-01-01T00:00:00.000Z',
    tags: [],
  };
  if (isStock) {
    base.exchangeId = 'ex-us';
    base.canonicalSymbol = 'AAPL';
  }
  return { ...base, ...overrides } as unknown as CreatePositionDto;
}

function makePositionRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pos-1',
    portfolioId: 'portfolio-1',
    ticker: 'AAPL',
    assetType: 'STOCK',
    exchange: 'US Exchanges',
    currency: 'USD',
    entryDate: new Date('2026-01-01T00:00:00.000Z'),
    exitDate: null,
    initialStopLoss: null,
    currentStopLoss: null,
    tags: [],
    remarks: null,
    benchmark: null,
    targetNavPercent: null,
    cryptoAssetId: null,
    exchangeId: 'ex-us',
    canonicalSymbol: 'AAPL',
    customName: null,
    manualPrice: null,
    manualPriceUpdatedAt: null,
    currentQuantity: new Decimal(0),
    averageEntryPrice: new Decimal(0),
    realisedPnl: new Decimal(0),
    lastTransactionDate: null,
    deletedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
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

describe('PositionsService', () => {
  let service: PositionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPortfolio.getDefaultPortfolioId.mockResolvedValue('portfolio-1');
    mockPrisma.exchange.findUnique.mockResolvedValue(US_EXCHANGE_ROW);
    mockPrisma.cryptoAsset.findUnique.mockResolvedValue({
      id: 'crypto-btc',
      symbol: 'BTC',
    });
    mockCryptoLivePrices.isLivePriceable.mockResolvedValue(true);

    mockBackfillService.primeKey.mockResolvedValue({
      enqueued: true,
      warmedSync: false,
    });
    mockPrisma.transaction.findFirst.mockResolvedValue(null);
    mockPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PositionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: StockRefreshService, useValue: mockStockRefresh },
        { provide: CryptoRefreshService, useValue: mockCryptoRefresh },
        { provide: CryptoLivePriceRouter, useValue: mockCryptoLivePrices },
        { provide: StockAssetService, useValue: mockStockAsset },
        { provide: PortfolioService, useValue: mockPortfolio },
        { provide: BackfillService, useValue: mockBackfillService },
      ],
    }).compile();

    service = module.get<PositionsService>(PositionsService);
  });

  describe('update', () => {
    it('updates mutable position fields', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());
      mockPrisma.position.update.mockResolvedValue(
        makePositionRecord({
          entryDate: new Date('2026-01-02T00:00:00.000Z'),
          remarks: 'Updated plan',
        }),
      );

      const result = await service.update('pos-1', 'user-1', {
        entryDate: '2026-01-02T00:00:00.000Z',
        remarks: 'Updated plan',
      });

      const updateArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(updateArg).toMatchObject({
        where: { id: 'pos-1' },
        data: {
          entryDate: new Date('2026-01-02T00:00:00.000Z'),
          remarks: 'Updated plan',
        },
      });
      expect(result.remarks).toBe('Updated plan');
    });

    it('rejects currency updates even if a caller bypasses the DTO shape', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());

      await expect(
        service.update('pos-1', 'user-1', {
          currency: 'HKD',
        } as unknown as UpdatePositionDto),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrisma.position.update).not.toHaveBeenCalled();
    });

    it('persists benchmark on update (set + clear)', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());
      mockPrisma.position.update.mockResolvedValue(
        makePositionRecord({ benchmark: 'SPY' }),
      );

      const setResult = await service.update('pos-1', 'user-1', {
        benchmark: 'SPY',
      });
      const setArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(setArg.data).toMatchObject({ benchmark: 'SPY' });
      expect(setResult.benchmark).toBe('SPY');

      mockPrisma.position.update.mockClear();
      mockPrisma.position.update.mockResolvedValue(
        makePositionRecord({ benchmark: null }),
      );
      const clearResult = await service.update('pos-1', 'user-1', {
        benchmark: null,
      });
      const clearArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(clearArg.data).toMatchObject({ benchmark: null });
      expect(clearResult.benchmark).toBeNull();
    });

    it('persists targetNavPercent on update (set + clear + omit)', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());

      // set
      mockPrisma.position.update.mockResolvedValue(
        makePositionRecord({ targetNavPercent: new Decimal('12.34') }),
      );
      const setResult = await service.update('pos-1', 'user-1', {
        targetNavPercent: '12.34',
      });
      const setArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(setArg.data).toMatchObject({ targetNavPercent: '12.34' });
      expect(setResult.targetNavPercent).toBe('12.34');

      // explicit null clears
      mockPrisma.position.update.mockClear();
      mockPrisma.position.update.mockResolvedValue(
        makePositionRecord({ targetNavPercent: null }),
      );
      const clearResult = await service.update('pos-1', 'user-1', {
        targetNavPercent: null,
      });
      const clearArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(clearArg.data).toMatchObject({ targetNavPercent: null });
      expect(clearResult.targetNavPercent).toBeNull();

      // omission leaves the field untouched (the `!== undefined` guard)
      mockPrisma.position.update.mockClear();
      mockPrisma.position.update.mockResolvedValue(makePositionRecord());
      await service.update('pos-1', 'user-1', { benchmark: 'SPY' });
      const omitArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(omitArg.data).not.toHaveProperty('targetNavPercent');
    });
  });

  // ─── create — STOCK positions ────────────────────────────────────────────────

  describe('create — STOCK asset type', () => {
    describe('happy path', () => {
      it('creates and returns the position when ticker is successfully cached', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'CACHED' as PrimeCacheOutcome,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        const result = await service.create('user-1', makeCreateDto());

        expect(mockPortfolio.getDefaultPortfolioId).toHaveBeenCalledWith(
          'user-1',
        );
        expect(
          mockStockRefresh.checkListingForNewPosition,
        ).toHaveBeenCalledWith('AAPL', 'AAPL');
        expect(mockPrisma.position.create).toHaveBeenCalledTimes(1);
        const createArg = (
          mockPrisma.position.create.mock.calls as [Prisma.PositionCreateArgs][]
        )[0][0];
        expect(createArg.data).toMatchObject({
          portfolioId: 'portfolio-1',
          ticker: 'AAPL',
          assetType: AssetType.STOCK,
          exchangeId: 'ex-us',
          canonicalSymbol: 'AAPL',
        });
        expect(result.portfolioId).toBe('portfolio-1');
        expect(result.ticker).toBe('AAPL');
      });

      it('creates the position when ticker is already cached in Redis', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'ALREADY_CACHED' as PrimeCacheOutcome,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await expect(
          service.create('user-1', makeCreateDto()),
        ).resolves.toBeDefined();
        expect(mockPrisma.position.create).toHaveBeenCalledTimes(1);
      });

      it('derives the exchange display name from the resolved Exchange row', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'CACHED' as PrimeCacheOutcome,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await service.create('user-1', makeCreateDto());

        const createArg = (
          mockPrisma.position.create.mock.calls as [Prisma.PositionCreateArgs][]
        )[0][0];
        expect(createArg.data.exchange).toBe('US Exchanges');
      });

      it('registers the StockAsset (name resolution) for STOCK positions', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'CACHED' as PrimeCacheOutcome,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await service.create('user-1', makeCreateDto());

        expect(mockStockAsset.registerFromPosition).toHaveBeenCalledWith(
          expect.objectContaining({
            canonicalSymbol: 'AAPL',
            ticker: 'AAPL',
          }),
        );
      });
    });

    describe('reused on-demand quote', () => {
      const record = {
        ticker: 'AAPL',
        listing: 'AAPL',
        assetType: 'STOCK' as const,
        price: 185.5,
        open: null,
        high: null,
        low: null,
        volume: null,
        previousClose: null,
        change: null,
        changePercent: null,
        latestTradingDay: null,
        updatedAt: '2026-10-26T14:33:41.000Z',
        providerAsOf: null,
      };

      it('saves the position, THEN writes the reused price to the shared cache', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'QUOTE_REUSED',
          listing: 'AAPL',
          record,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await service.create('user-1', makeCreateDto());

        expect(mockStockRefresh.cacheQuoteForNewPosition).toHaveBeenCalledWith(
          'AAPL',
          record,
        );
        expect(
          mockPrisma.position.create.mock.invocationCallOrder[0],
        ).toBeLessThan(
          mockStockRefresh.cacheQuoteForNewPosition.mock.invocationCallOrder[0],
        );
      });

      it('still returns the saved position when the cache write fails', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'QUOTE_REUSED',
          listing: 'AAPL',
          record,
        });
        mockStockRefresh.cacheQuoteForNewPosition.mockRejectedValueOnce(
          new Error('redis down'),
        );
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await expect(
          service.create('user-1', makeCreateDto()),
        ).resolves.toMatchObject({ ticker: 'AAPL' });
      });

      it('writes nothing to the shared cache when the create fails', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'QUOTE_REUSED',
          listing: 'AAPL',
          record,
        });
        mockPrisma.position.create.mockRejectedValue(new Error('db down'));

        await expect(
          service.create('user-1', makeCreateDto()),
        ).rejects.toThrow();
        expect(
          mockStockRefresh.cacheQuoteForNewPosition,
        ).not.toHaveBeenCalled();
      });

      it('writes nothing extra when the price came from a normal prime', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'CACHED' as PrimeCacheOutcome,
        });
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await service.create('user-1', makeCreateDto());

        expect(
          mockStockRefresh.cacheQuoteForNewPosition,
        ).not.toHaveBeenCalled();
      });
    });

    describe('invalid stock symbol', () => {
      it('throws BadRequestException with INVALID_STOCK_SYMBOL error code', async () => {
        mockStockRefresh.checkListingForNewPosition.mockRejectedValue(
          new InvalidStockSymbolError('AAPL'),
        );
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          BadRequestException,
        );
      });

      it('does NOT write to the database when symbol is invalid', async () => {
        mockStockRefresh.checkListingForNewPosition.mockRejectedValue(
          new InvalidStockSymbolError('AAPL'),
        );
        await expect(
          service.create('user-1', makeCreateDto()),
        ).rejects.toThrow();
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('Finnhub not configured', () => {
      it('throws ServiceUnavailableException with MARKET_DATA_SERVICE_UNAVAILABLE error code', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'NOT_CONFIGURED' as PrimeCacheOutcome,
        });
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('rate limit exhausted on cold ticker', () => {
      it('throws ServiceUnavailableException with FINNHUB_RATE_LIMITED', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'RATE_LIMITED' as PrimeCacheOutcome,
        });
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('transient Finnhub error on cold ticker', () => {
      it('throws ServiceUnavailableException with FINNHUB_FETCH_ERROR', async () => {
        mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
          outcome: 'FETCH_ERROR' as PrimeCacheOutcome,
        });
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('unexpected errors', () => {
      it('throws InternalServerErrorException for unknown errors from checkListingForNewPosition', async () => {
        mockStockRefresh.checkListingForNewPosition.mockRejectedValue(
          new Error('boom'),
        );
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          InternalServerErrorException,
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('exchange resolution validation', () => {
      it('throws MISSING_EXCHANGE_RESOLUTION when exchangeId is absent', async () => {
        await expect(
          service.create('user-1', makeCreateDto({ exchangeId: undefined })),
        ).rejects.toThrow(BadRequestException);
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });

      it('throws MISSING_EXCHANGE_RESOLUTION when canonicalSymbol is absent', async () => {
        await expect(
          service.create(
            'user-1',
            makeCreateDto({ canonicalSymbol: undefined }),
          ),
        ).rejects.toThrow(BadRequestException);
      });

      it('throws INVALID_EXCHANGE_ID when exchangeId does not exist in DB', async () => {
        mockPrisma.exchange.findUnique.mockResolvedValue(null);
        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          BadRequestException,
        );
      });

      it('throws CRYPTO_ASSET_NOT_ALLOWED when STOCK positions supply cryptoAssetId', async () => {
        await expectBadRequestErrorCode(
          () =>
            service.create(
              'user-1',
              makeCreateDto({ cryptoAssetId: 'crypto-btc' }),
            ),
          'CRYPTO_ASSET_NOT_ALLOWED',
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });
  });

  // ─── create — non-STOCK asset type ───────────────────────────────────────────

  describe('create — CRYPTO asset type', () => {
    it('skips Finnhub validation entirely for CRYPTO positions', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          assetType: 'CRYPTO',
          exchange: '',
          exchangeId: null,
          canonicalSymbol: null,
          cryptoAssetId: 'crypto-btc',
          ticker: 'BTC',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          assetType: AssetType.CRYPTO,
          ticker: 'BTC',
          cryptoAssetId: 'crypto-btc',
          exchangeId: undefined,
          canonicalSymbol: undefined,
        }),
      );

      expect(
        mockStockRefresh.checkListingForNewPosition,
      ).not.toHaveBeenCalled();
    });

    it('does NOT register a StockAsset for CRYPTO (name comes from CryptoAsset)', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          assetType: 'CRYPTO',
          exchange: '',
          exchangeId: null,
          canonicalSymbol: null,
          cryptoAssetId: 'crypto-btc',
          ticker: 'BTC',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          assetType: AssetType.CRYPTO,
          ticker: 'BTC',
          cryptoAssetId: 'crypto-btc',
          exchangeId: undefined,
          canonicalSymbol: undefined,
        }),
      );

      expect(mockStockAsset.registerFromPosition).not.toHaveBeenCalled();
    });

    it('primes the Redis cache immediately for CRYPTO positions with a cryptoAssetId', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          assetType: 'CRYPTO',
          exchange: '',
          exchangeId: null,
          canonicalSymbol: null,
          cryptoAssetId: 'crypto-btc',
          ticker: 'BTC',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          assetType: AssetType.CRYPTO,
          ticker: 'BTC',
          cryptoAssetId: 'crypto-btc',
          exchangeId: undefined,
          canonicalSymbol: undefined,
        }),
      );

      expect(mockCryptoRefresh.primeCacheForAsset).toHaveBeenCalledWith(
        'BTC',
        'crypto-btc',
      );
    });

    it('throws EXCHANGE_FIELDS_NOT_ALLOWED when CRYPTO positions supply exchangeId or canonicalSymbol', async () => {
      await expect(
        service.create(
          'user-1',
          makeCreateDto({
            assetType: AssetType.CRYPTO,
            ticker: 'BTC',
            cryptoAssetId: 'crypto-btc',
            exchangeId: 'ex-us',
            canonicalSymbol: 'BTC',
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
    });

    it('rejects CRYPTO position creation when cryptoAssetId is missing', async () => {
      await expect(
        service.create(
          'user-1',
          makeCreateDto({
            assetType: AssetType.CRYPTO,
            ticker: 'BTC',
            exchangeId: undefined,
            canonicalSymbol: undefined,
            // no cryptoAssetId
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
      expect(mockCryptoRefresh.primeCacheForAsset).not.toHaveBeenCalled();
    });

    it('throws INVALID_CRYPTO_ASSET_ID when cryptoAssetId does not exist', async () => {
      mockPrisma.cryptoAsset.findUnique.mockResolvedValue(null);

      await expectBadRequestErrorCode(
        () =>
          service.create(
            'user-1',
            makeCreateDto({
              assetType: AssetType.CRYPTO,
              ticker: 'BTC',
              cryptoAssetId: 'missing-asset',
              exchangeId: undefined,
              canonicalSymbol: undefined,
            }),
          ),
        'INVALID_CRYPTO_ASSET_ID',
      );
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
      expect(mockCryptoRefresh.primeCacheForAsset).not.toHaveBeenCalled();
    });

    it('throws CRYPTO_ASSET_NOT_PRICEABLE when no live provider has a mapping for the asset', async () => {
      mockCryptoLivePrices.isLivePriceable.mockResolvedValue(false);

      await expectBadRequestErrorCode(
        () =>
          service.create(
            'user-1',
            makeCreateDto({
              assetType: AssetType.CRYPTO,
              ticker: 'BTC',
              cryptoAssetId: 'crypto-btc',
              exchangeId: undefined,
              canonicalSymbol: undefined,
            }),
          ),
        'CRYPTO_ASSET_NOT_PRICEABLE',
      );
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
      expect(mockCryptoRefresh.primeCacheForAsset).not.toHaveBeenCalled();
    });
  });

  // ─── create — CUSTOM positions (ADR-51: no provider, manual pricing) ────────

  describe('create — CUSTOM asset type', () => {
    function makeCustomDto(overrides: Record<string, unknown> = {}) {
      return makeCreateDto({
        assetType: AssetType.CUSTOM,
        ticker: 'MYASSET',
        exchangeId: undefined,
        canonicalSymbol: undefined,
        ...overrides,
      });
    }

    function makeCustomRecord(overrides: Record<string, unknown> = {}) {
      return makePositionRecord({
        assetType: 'CUSTOM',
        ticker: 'MYASSET',
        exchange: '',
        exchangeId: null,
        canonicalSymbol: null,
        ...overrides,
      });
    }

    it('creates without touching Finnhub, CoinGecko, StockAsset, or the backfill primer', async () => {
      mockPrisma.position.create.mockResolvedValue(makeCustomRecord());

      await service.create('user-1', makeCustomDto());

      expect(
        mockStockRefresh.checkListingForNewPosition,
      ).not.toHaveBeenCalled();
      expect(mockCryptoRefresh.primeCacheForAsset).not.toHaveBeenCalled();
      expect(mockStockAsset.registerFromPosition).not.toHaveBeenCalled();
      expect(mockBackfillService.primeKey).not.toHaveBeenCalled();
    });

    it('stores the trimmed customName and never sets manualPrice at create', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makeCustomRecord({ customName: 'My asset' }),
      );

      const result = await service.create(
        'user-1',
        makeCustomDto({ customName: '  My asset  ' }),
      );

      const createArg = (
        mockPrisma.position.create.mock.calls as [Prisma.PositionCreateArgs][]
      )[0][0];
      expect(createArg.data).toMatchObject({
        assetType: 'CUSTOM',
        ticker: 'MYASSET',
        customName: 'My asset',
        cryptoAssetId: null,
        canonicalSymbol: null,
        exchangeId: null,
      });
      expect(createArg.data).not.toHaveProperty('manualPrice');
      expect(createArg.data).not.toHaveProperty('manualPriceUpdatedAt');
      expect(result.customName).toBe('My asset');
    });

    it('collapses a whitespace-only customName to null (never an empty string)', async () => {
      mockPrisma.position.create.mockResolvedValue(makeCustomRecord());

      await service.create('user-1', makeCustomDto({ customName: '   ' }));

      const createArg = (
        mockPrisma.position.create.mock.calls as [Prisma.PositionCreateArgs][]
      )[0][0];
      expect(createArg.data.customName).toBeNull();
    });

    it('rejects exchange fields on CUSTOM positions', async () => {
      await expectBadRequestErrorCode(
        () =>
          service.create(
            'user-1',
            makeCustomDto({ exchangeId: 'ex-us', canonicalSymbol: 'MYASSET' }),
          ),
        'EXCHANGE_FIELDS_NOT_ALLOWED',
      );
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
    });

    it('rejects cryptoAssetId on CUSTOM positions', async () => {
      await expectBadRequestErrorCode(
        () =>
          service.create(
            'user-1',
            makeCustomDto({ cryptoAssetId: 'crypto-btc' }),
          ),
        'CRYPTO_ASSET_NOT_ALLOWED',
      );
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
    });

    it('rejects customName on non-CUSTOM positions (create + update)', async () => {
      await expectBadRequestErrorCode(
        () => service.create('user-1', makeCreateDto({ customName: 'A name' })),
        'CUSTOM_NAME_NOT_ALLOWED',
      );
      expect(mockPrisma.position.create).not.toHaveBeenCalled();

      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());
      await expectBadRequestErrorCode(
        () => service.update('pos-1', 'user-1', { customName: 'A name' }),
        'CUSTOM_NAME_NOT_ALLOWED',
      );
      expect(mockPrisma.position.update).not.toHaveBeenCalled();
    });

    it('updates and clears customName on a CUSTOM position', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makeCustomRecord());

      mockPrisma.position.update.mockResolvedValue(
        makeCustomRecord({ customName: 'Renamed' }),
      );
      const setResult = await service.update('pos-1', 'user-1', {
        customName: '  Renamed ',
      });
      const setArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(setArg.data).toMatchObject({ customName: 'Renamed' });
      expect(setResult.customName).toBe('Renamed');

      // Explicit null clears (emptiness-is-not-absence: null ≠ omitted).
      mockPrisma.position.update.mockClear();
      mockPrisma.position.update.mockResolvedValue(
        makeCustomRecord({ customName: null }),
      );
      const clearResult = await service.update('pos-1', 'user-1', {
        customName: null,
      });
      const clearArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(clearArg.data).toMatchObject({ customName: null });
      expect(clearResult.customName).toBeNull();

      // Omission leaves the field untouched.
      mockPrisma.position.update.mockClear();
      mockPrisma.position.update.mockResolvedValue(makeCustomRecord());
      await service.update('pos-1', 'user-1', { remarks: 'note' });
      const omitArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(omitArg.data).not.toHaveProperty('customName');
    });
  });

  // ─── manual price (PATCH /positions/:id/manual-price — ADR-51 phase 2) ─────

  describe('updateManualPrice', () => {
    function makeCustomHolding(overrides: Record<string, unknown> = {}) {
      return makePositionRecord({
        assetType: 'CUSTOM',
        ticker: 'MYASSET',
        exchange: '',
        exchangeId: null,
        canonicalSymbol: null,
        entryDate: new Date('2026-01-10T00:00:00.000Z'),
        ...overrides,
      });
    }

    function evictedDays(): Date[] {
      return (
        mockPrisma.navSnapshot.deleteMany.mock.calls as [
          { where: { date: { gte: Date } } },
        ][]
      ).map((c) => c[0].where.date.gte);
    }

    it('updates manualPrice, stamps manualPriceUpdatedAt, and evicts from the last trade day', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makeCustomHolding());
      mockPrisma.transaction.findFirst.mockResolvedValue({
        date: new Date('2026-03-05T14:00:00.000Z'),
      });
      mockPrisma.position.update.mockResolvedValue(
        makeCustomHolding({
          manualPrice: new Decimal('120.5'),
          manualPriceUpdatedAt: new Date('2026-07-03T00:00:00.000Z'),
        }),
      );

      const result = await service.updateManualPrice('pos-1', 'user-1', {
        price: '120.5',
      });

      const updateArg = (
        mockPrisma.position.update.mock.calls as [Prisma.PositionUpdateArgs][]
      )[0][0];
      expect(updateArg.data.manualPrice).toBe('120.5');
      expect(updateArg.data.manualPriceUpdatedAt).toBeInstanceOf(Date);
      expect(result.manualPrice).toBe('120.5');
      expect(result.manualPriceUpdatedAt).toBe('2026-07-03T00:00:00.000Z');
      // Eviction from the last BUY/SELL day (the reshaped segment's start).
      expect(evictedDays()).toEqual([new Date('2026-03-05T00:00:00.000Z')]);
    });

    it('bounds the trade-anchor lookup by the PREVIOUS manual anchor, not "now"', async () => {
      // A trade placed AFTER the previous manual anchor: removing the old
      // anchor reshapes the segment leading into it, which starts at the last
      // trade BEFORE that anchor — the lookup must be bounded by it.
      const previousAnchor = new Date('2026-04-01T15:30:00.000Z');
      mockPrisma.position.findUnique.mockResolvedValue(
        makeCustomHolding({
          manualPrice: new Decimal('100'),
          manualPriceUpdatedAt: previousAnchor,
        }),
      );
      mockPrisma.transaction.findFirst.mockResolvedValue({
        date: new Date('2026-02-01T00:00:00.000Z'),
      });
      mockPrisma.position.update.mockResolvedValue(makeCustomHolding());

      await service.updateManualPrice('pos-1', 'user-1', { price: '110' });

      const findFirstArg = (
        mockPrisma.transaction.findFirst.mock.calls as [
          Prisma.TransactionFindFirstArgs,
        ][]
      )[0][0];
      // Strictly before the anchor's UTC DAY start — a trade on the anchor's
      // own day is masked by the manual anchor (day-granular tie rule) and
      // must not shrink the eviction window.
      expect(findFirstArg.where).toMatchObject({
        positionId: 'pos-1',
        deletedAt: null,
        type: { in: ['BUY', 'SELL'] },
        date: { lt: new Date('2026-04-01T00:00:00.000Z') },
      });
      expect(evictedDays()).toEqual([new Date('2026-02-01T00:00:00.000Z')]);
    });

    it('falls back to the entryDate day when the position has no trades', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makeCustomHolding());
      mockPrisma.transaction.findFirst.mockResolvedValue(null);
      mockPrisma.position.update.mockResolvedValue(makeCustomHolding());

      await service.updateManualPrice('pos-1', 'user-1', { price: '50' });

      expect(evictedDays()).toEqual([new Date('2026-01-10T00:00:00.000Z')]);
    });

    it('accepts a genuine 0 price (a worthless asset is a real value)', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makeCustomHolding());
      mockPrisma.position.update.mockResolvedValue(
        makeCustomHolding({ manualPrice: new Decimal(0) }),
      );

      const result = await service.updateManualPrice('pos-1', 'user-1', {
        price: '0',
      });
      expect(result.manualPrice).toBe('0');
    });

    it('rejects a negative price', async () => {
      await expectBadRequestErrorCode(
        () => service.updateManualPrice('pos-1', 'user-1', { price: '-1' }),
        'INVALID_MANUAL_PRICE',
      );
      expect(mockPrisma.position.update).not.toHaveBeenCalled();
    });

    it('rejects non-CUSTOM positions with MANUAL_PRICE_NOT_ALLOWED', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(makePositionRecord());

      await expectBadRequestErrorCode(
        () => service.updateManualPrice('pos-1', 'user-1', { price: '10' }),
        'MANUAL_PRICE_NOT_ALLOWED',
      );
      expect(mockPrisma.position.update).not.toHaveBeenCalled();
      expect(mockPrisma.navSnapshot.deleteMany).not.toHaveBeenCalled();
    });

    it('404s on a missing, foreign, or soft-deleted position', async () => {
      mockPrisma.position.findUnique.mockResolvedValue(null);
      await expect(
        service.updateManualPrice('missing', 'user-1', { price: '10' }),
      ).rejects.toThrow(NotFoundException);

      mockPrisma.position.findUnique.mockResolvedValue(
        makeCustomHolding({ portfolioId: 'someone-elses' }),
      );
      await expect(
        service.updateManualPrice('pos-1', 'user-1', { price: '10' }),
      ).rejects.toThrow(NotFoundException);

      mockPrisma.position.findUnique.mockResolvedValue(
        makeCustomHolding({ deletedAt: new Date() }),
      );
      await expect(
        service.updateManualPrice('pos-1', 'user-1', { price: '10' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.position.update).not.toHaveBeenCalled();
    });
  });

  // §6.6 part 1 — historical backfill priming on position-create. The
  // `BackfillService.primeKey` call is the user-facing fix for "new ticker
  // shows blank for hours behind the 6h tick / STOCK off-hours gate". These
  // tests pin the per-asset-type prime calls; the actual fire-and-forget
  // dispatch is covered in `backfill.service.spec.ts`.
  describe('create — primes historical backfill', () => {
    it('STOCK position primes (STOCK, canonicalSymbol) on create', async () => {
      mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
        outcome: 'CACHED' as PrimeCacheOutcome,
      });
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({ canonicalSymbol: 'AAPL', currency: 'USD' }),
      );

      await service.create('user-1', makeCreateDto());

      expect(mockBackfillService.primeKey).toHaveBeenCalledWith(
        'STOCK',
        'AAPL',
        { syncTimeoutMs: expect.any(Number) as number },
      );
      // USD position currency → no FX prime (USD is the pivot).
      expect(mockBackfillService.primeKey).not.toHaveBeenCalledWith(
        'FX',
        'USD',
        expect.anything(),
      );
    });

    it('STOCK position falls back to ticker when canonicalSymbol is null', async () => {
      // Defence: nothing in the create path stores a STOCK position with a
      // null canonicalSymbol (it's required by validation), but the prime
      // key must still match the sweep / pending-list / fact-version
      // convention (`canonicalSymbol ?? ticker`).
      mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
        outcome: 'CACHED' as PrimeCacheOutcome,
      });
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({ canonicalSymbol: null, ticker: 'GE' }),
      );

      await service.create('user-1', makeCreateDto());

      expect(mockBackfillService.primeKey).toHaveBeenCalledWith('STOCK', 'GE', {
        syncTimeoutMs: expect.any(Number) as number,
      });
    });

    it('STOCK position with non-USD currency primes ONLY the stock key (FX is preemptive)', async () => {
      // Preemptive FX coverage (decision 2026-05-22): the FX backfiller's
      // `discoverKeys` returns every SUPPORTED_CURRENCIES non-USD entry
      // unconditionally, so HKD's FX history is already populated by the
      // regular tick — no demand-driven FX prime needed on
      // position-create.
      mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
        outcome: 'CACHED' as PrimeCacheOutcome,
      });
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({ canonicalSymbol: '2828', currency: 'HKD' }),
      );

      await service.create('user-1', makeCreateDto());

      expect(mockBackfillService.primeKey).toHaveBeenCalledWith(
        'STOCK',
        '2828',
        { syncTimeoutMs: expect.any(Number) as number },
      );
      expect(mockBackfillService.primeKey).not.toHaveBeenCalledWith(
        'FX',
        'HKD',
        expect.anything(),
      );
      // Exactly one prime call (the STOCK one).
      expect(mockBackfillService.primeKey).toHaveBeenCalledTimes(1);
    });

    it('CRYPTO position primes (CRYPTO, cryptoAssetId) — never STOCK', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          assetType: 'CRYPTO',
          exchange: '',
          exchangeId: null,
          canonicalSymbol: null,
          cryptoAssetId: 'crypto-btc',
          ticker: 'BTC',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          assetType: AssetType.CRYPTO,
          ticker: 'BTC',
          cryptoAssetId: 'crypto-btc',
          exchangeId: undefined,
          canonicalSymbol: undefined,
        }),
      );

      expect(mockBackfillService.primeKey).toHaveBeenCalledWith(
        'CRYPTO',
        'crypto-btc',
        { syncTimeoutMs: expect.any(Number) as number },
      );
      expect(mockBackfillService.primeKey).not.toHaveBeenCalledWith(
        'STOCK',
        expect.anything(),
        expect.anything(),
      );
      // CRYPTO positions are USD-denominated → no FX prime.
      expect(mockBackfillService.primeKey).not.toHaveBeenCalledWith(
        'FX',
        'USD',
        expect.anything(),
      );
    });

    it('primeKey errors must NOT fail the position-create request (§6.6 invariant)', async () => {
      // The write path must not hard-depend on a provider (or even on the
      // backfill_state enqueue working): the position is already persisted
      // by the time we get here, so a prime failure must NEVER bubble up
      // and misleadingly look like create-failed. The unprimed key drops
      // back to the regular 6h tick — degraded UX, not data loss.
      mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
        outcome: 'CACHED' as PrimeCacheOutcome,
      });
      mockPrisma.position.create.mockResolvedValue(makePositionRecord());
      mockBackfillService.primeKey.mockRejectedValue(
        new Error('downstream provider blew up'),
      );

      const result = await service.create('user-1', makeCreateDto());

      expect(result.ticker).toBe('AAPL');
      // Prime was attempted; failure was swallowed.
      expect(mockBackfillService.primeKey).toHaveBeenCalled();
    });

    // §6.6 part 3 / 5c — best-effort sync warm-up. The create path must
    // pass a strictly-positive `syncTimeoutMs` so a healthy provider
    // populates the equity curve before the user sees the dashboard.
    // Every prime call (STOCK or CRYPTO) must carry the option; an
    // accidental missing-arg in either branch would silently regress
    // back to pure 5b fire-and-forget on that asset type.
    it('every primeKey call on the create path carries a strictly-positive syncTimeoutMs (5c)', async () => {
      // Two creates: one STOCK, one CRYPTO — both branches exercised.
      mockStockRefresh.checkListingForNewPosition.mockResolvedValue({
        outcome: 'CACHED' as PrimeCacheOutcome,
      });
      mockPrisma.position.create
        .mockResolvedValueOnce(makePositionRecord())
        .mockResolvedValueOnce(
          makePositionRecord({
            assetType: 'CRYPTO',
            exchange: '',
            exchangeId: null,
            canonicalSymbol: null,
            cryptoAssetId: 'crypto-btc',
            ticker: 'BTC',
          }),
        );

      await service.create('user-1', makeCreateDto());
      await service.create(
        'user-1',
        makeCreateDto({
          assetType: AssetType.CRYPTO,
          ticker: 'BTC',
          cryptoAssetId: 'crypto-btc',
          exchangeId: undefined,
          canonicalSymbol: undefined,
        }),
      );

      const calls = mockBackfillService.primeKey.mock.calls as Array<
        [unknown, unknown, { syncTimeoutMs: number } | undefined]
      >;
      expect(calls.length).toBe(2);
      for (const [, , options] of calls) {
        expect(options).toBeDefined();
        expect(options?.syncTimeoutMs).toBeGreaterThan(0);
      }
    });
  });

  describe('deleteAllForUser (dev nuke)', () => {
    it('wipes every live position by delegating all their ids to bulkDelete', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        { id: 'pos-1' },
        { id: 'pos-2' },
      ]);
      const bulkSpy = jest
        .spyOn(service, 'bulkDelete')
        .mockResolvedValue({ deleted: 2 });

      await expect(service.deleteAllForUser('user-1')).resolves.toEqual({
        deleted: 2,
      });
      expect(mockPrisma.position.findMany).toHaveBeenCalledWith({
        where: { portfolioId: 'portfolio-1', deletedAt: null },
        select: { id: true },
      });
      expect(bulkSpy).toHaveBeenCalledWith(['pos-1', 'pos-2'], 'user-1');
    });

    it('still delegates (deleted: 0) when there are no positions', async () => {
      mockPrisma.position.findMany.mockResolvedValue([]);
      const bulkSpy = jest
        .spyOn(service, 'bulkDelete')
        .mockResolvedValue({ deleted: 0 });

      await expect(service.deleteAllForUser('user-1')).resolves.toEqual({
        deleted: 0,
      });
      expect(bulkSpy).toHaveBeenCalledWith([], 'user-1');
    });
  });
});
