import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PositionsService } from './positions.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  StockRefreshService,
  PrimeCacheOutcome,
} from '../market-data/stock-refresh.service';
import { CryptoRefreshService } from '../market-data/crypto-refresh.service';
import { InvalidStockSymbolError } from '../market-data/errors/invalid-stock-symbol.error';
import { AssetType, CreatePositionDto } from './dto/create-position.dto';

const mockPrisma = {
  position: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
    count: jest.fn(),
  },
  exchange: {
    findUnique: jest.fn(),
  },
};

const US_EXCHANGE_ROW = {
  id: 'ex-us',
  finnhubExchangeId: 'US',
  name: 'US Exchanges',
  currency: 'USD',
};

const mockStockRefresh = {
  primeCacheIfMissing: jest.fn(),
};

const mockCryptoRefresh = {
  primeCacheForCoin: jest.fn().mockResolvedValue(undefined),
};

function makeCreateDto(overrides: Record<string, any> = {}): CreatePositionDto {
  const isStock = (overrides.assetType ?? AssetType.STOCK) === AssetType.STOCK;
  const base: Record<string, any> = {
    ticker: 'AAPL',
    assetType: AssetType.STOCK,
    currency: 'USD',
    entryDate: '2026-01-01T00:00:00.000Z',
    tags: [],
  };
  if (isStock) {
    base.exchangeId = 'ex-us';
    base.finnhubSymbolId = 'AAPL';
  }
  return { ...base, ...overrides } as CreatePositionDto;
}

function makePositionRecord(overrides: Record<string, any> = {}) {
  return {
    id: 'pos-1',
    userId: 'user-1',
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
    coinGeckoId: null,
    exchangeId: 'ex-us',
    finnhubSymbolId: 'AAPL',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('PositionsService', () => {
  let service: PositionsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.exchange.findUnique.mockResolvedValue(US_EXCHANGE_ROW);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PositionsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: StockRefreshService, useValue: mockStockRefresh },
        { provide: CryptoRefreshService, useValue: mockCryptoRefresh },
      ],
    }).compile();

    service = module.get<PositionsService>(PositionsService);
  });

  // ─── create — STOCK positions ────────────────────────────────────────────────

  describe('create — STOCK asset type', () => {
    describe('happy path', () => {
      it('creates and returns the position when ticker is successfully cached', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'CACHED' as PrimeCacheOutcome,
        );
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        const result = await service.create('user-1', makeCreateDto());

        expect(result).toMatchObject({ ticker: 'AAPL', assetType: 'STOCK' });
        expect(mockPrisma.position.create).toHaveBeenCalledTimes(1);
      });

      it('creates the position when ticker is already cached in Redis', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'ALREADY_CACHED' as PrimeCacheOutcome,
        );
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        const result = await service.create('user-1', makeCreateDto());

        expect(result).toMatchObject({ ticker: 'AAPL' });
        expect(mockPrisma.position.create).toHaveBeenCalledTimes(1);
      });

      it('maps the created prisma record to the response DTO shape', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'CACHED' as PrimeCacheOutcome,
        );
        mockPrisma.position.create.mockResolvedValue(
          makePositionRecord({ ticker: 'MSFT', currency: 'USD' }),
        );

        const result = await service.create(
          'user-1',
          makeCreateDto({ ticker: 'MSFT' }),
        );

        expect(result.ticker).toBe('MSFT');
        expect(result.entryDate).toBe('2026-01-01T00:00:00.000Z');
        expect(result.exitDate).toBeNull();
        expect(result).not.toHaveProperty('__prismaModel'); // plain DTO, not Prisma model
      });
    });

    describe('invalid stock symbol', () => {
      it('throws BadRequestException with INVALID_STOCK_SYMBOL error code', async () => {
        mockStockRefresh.primeCacheIfMissing.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        await expect(
          service.create('user-1', makeCreateDto({ ticker: 'FAKEXYZ' })),
        ).rejects.toThrow(BadRequestException);
      });

      it('includes the correct errorCode in the exception response', async () => {
        mockStockRefresh.primeCacheIfMissing.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        try {
          await service.create('user-1', makeCreateDto({ ticker: 'FAKEXYZ' }));
          fail('expected BadRequestException');
        } catch (err) {
          expect(err).toBeInstanceOf(BadRequestException);
          expect((err as BadRequestException).getResponse()).toMatchObject({
            errorCode: 'INVALID_STOCK_SYMBOL',
            ticker: 'FAKEXYZ',
          });
        }
      });

      it('does NOT write to the database when symbol is invalid', async () => {
        mockStockRefresh.primeCacheIfMissing.mockRejectedValue(
          new InvalidStockSymbolError('FAKEXYZ'),
        );

        await expect(
          service.create('user-1', makeCreateDto({ ticker: 'FAKEXYZ' })),
        ).rejects.toThrow(BadRequestException);

        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('Finnhub not configured', () => {
      it('throws ServiceUnavailableException with MARKET_DATA_SERVICE_UNAVAILABLE error code', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'NOT_CONFIGURED' as PrimeCacheOutcome,
        );

        try {
          await service.create('user-1', makeCreateDto());
          fail('expected ServiceUnavailableException');
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceUnavailableException);
          expect(
            (err as ServiceUnavailableException).getResponse(),
          ).toMatchObject({
            errorCode: 'MARKET_DATA_SERVICE_UNAVAILABLE',
          });
        }
      });

      it('does NOT write to the database when Finnhub is not configured', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'NOT_CONFIGURED' as PrimeCacheOutcome,
        );

        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );

        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('rate limit exhausted on cold ticker', () => {
      it('throws ServiceUnavailableException with FINNHUB_RATE_LIMITED error code', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'RATE_LIMITED' as PrimeCacheOutcome,
        );

        try {
          await service.create('user-1', makeCreateDto());
          fail('expected ServiceUnavailableException');
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceUnavailableException);
          expect(
            (err as ServiceUnavailableException).getResponse(),
          ).toMatchObject({
            errorCode: 'FINNHUB_RATE_LIMITED',
          });
        }
      });

      it('does NOT write to the database when rate limited on a cold ticker', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'RATE_LIMITED' as PrimeCacheOutcome,
        );

        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );

        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('transient Finnhub error on cold ticker', () => {
      it('throws ServiceUnavailableException with FINNHUB_FETCH_ERROR error code', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'FETCH_ERROR' as PrimeCacheOutcome,
        );

        try {
          await service.create('user-1', makeCreateDto());
          fail('expected ServiceUnavailableException');
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceUnavailableException);
          expect(
            (err as ServiceUnavailableException).getResponse(),
          ).toMatchObject({
            errorCode: 'FINNHUB_FETCH_ERROR',
          });
        }
      });

      it('does NOT write to the database on a transient Finnhub error', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'FETCH_ERROR' as PrimeCacheOutcome,
        );

        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          ServiceUnavailableException,
        );

        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('unexpected errors', () => {
      it('throws InternalServerErrorException for unknown errors from primeCacheIfMissing', async () => {
        mockStockRefresh.primeCacheIfMissing.mockRejectedValue(
          new Error('Unexpected crash'),
        );

        await expect(service.create('user-1', makeCreateDto())).rejects.toThrow(
          InternalServerErrorException,
        );
      });

      it('does NOT write to the database on unexpected errors', async () => {
        mockStockRefresh.primeCacheIfMissing.mockRejectedValue(
          new Error('Unexpected crash'),
        );

        await expect(
          service.create('user-1', makeCreateDto()),
        ).rejects.toThrow();

        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });
    });

    describe('exchange resolution validation', () => {
      it('throws MISSING_EXCHANGE_RESOLUTION when exchangeId is absent', async () => {
        const dto = makeCreateDto();
        delete (dto as Partial<CreatePositionDto>).exchangeId;

        try {
          await service.create('user-1', dto);
          fail('expected BadRequestException');
        } catch (err) {
          expect(err).toBeInstanceOf(BadRequestException);
          expect((err as BadRequestException).getResponse()).toMatchObject({
            errorCode: 'MISSING_EXCHANGE_RESOLUTION',
          });
        }
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
        expect(mockStockRefresh.primeCacheIfMissing).not.toHaveBeenCalled();
      });

      it('throws MISSING_EXCHANGE_RESOLUTION when finnhubSymbolId is absent', async () => {
        const dto = makeCreateDto();
        delete (dto as Partial<CreatePositionDto>).finnhubSymbolId;

        await expect(service.create('user-1', dto)).rejects.toThrow(
          BadRequestException,
        );
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });

      it('throws INVALID_EXCHANGE_ID when exchangeId does not exist in DB', async () => {
        mockPrisma.exchange.findUnique.mockResolvedValueOnce(null);

        try {
          await service.create(
            'user-1',
            makeCreateDto({ exchangeId: 'ex-unknown' }),
          );
          fail('expected BadRequestException');
        } catch (err) {
          expect((err as BadRequestException).getResponse()).toMatchObject({
            errorCode: 'INVALID_EXCHANGE_ID',
          });
        }
        expect(mockPrisma.position.create).not.toHaveBeenCalled();
      });

      it('overrides any client-supplied exchange display name with the resolved exchange.name', async () => {
        mockStockRefresh.primeCacheIfMissing.mockResolvedValue(
          'CACHED' as PrimeCacheOutcome,
        );
        mockPrisma.position.create.mockResolvedValue(makePositionRecord());

        await service.create(
          'user-1',
          makeCreateDto({ exchange: 'BogusClientValue' }),
        );

        const createArg = (
          mockPrisma.position.create.mock.calls as [Prisma.PositionCreateArgs][]
        )[0][0];
        expect(createArg.data.exchange).toBe(US_EXCHANGE_ROW.name);
      });
    });
  });

  // ─── create — non-STOCK positions ───────────────────────────────────────────

  describe('create — non-STOCK asset type', () => {
    it('skips Finnhub validation entirely for CRYPTO positions', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          ticker: 'BTC',
          assetType: 'CRYPTO',
          coinGeckoId: 'bitcoin',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          ticker: 'BTC',
          assetType: AssetType.CRYPTO,
          coinGeckoId: 'bitcoin',
        }),
      );

      expect(mockStockRefresh.primeCacheIfMissing).not.toHaveBeenCalled();
      expect(mockPrisma.position.create).toHaveBeenCalledTimes(1);
    });

    it('primes the Redis cache immediately for CRYPTO positions with a coinGeckoId', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          ticker: 'BNB',
          assetType: 'CRYPTO',
          coinGeckoId: 'binancecoin',
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({
          ticker: 'BNB',
          assetType: AssetType.CRYPTO,
          coinGeckoId: 'binancecoin',
        }),
      );

      expect(mockCryptoRefresh.primeCacheForCoin).toHaveBeenCalledWith(
        'BNB',
        'binancecoin',
      );
    });

    it('throws EXCHANGE_FIELDS_NOT_ALLOWED when CRYPTO positions supply exchangeId or finnhubSymbolId', async () => {
      try {
        await service.create(
          'user-1',
          makeCreateDto({
            ticker: 'BTC',
            assetType: AssetType.CRYPTO,
            coinGeckoId: 'bitcoin',
            exchangeId: 'ex-us',
          }),
        );
        fail('expected BadRequestException');
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          errorCode: 'EXCHANGE_FIELDS_NOT_ALLOWED',
        });
      }
      expect(mockPrisma.position.create).not.toHaveBeenCalled();
    });

    it('skips cache priming for CRYPTO positions without a coinGeckoId (legacy)', async () => {
      mockPrisma.position.create.mockResolvedValue(
        makePositionRecord({
          ticker: 'BTC',
          assetType: 'CRYPTO',
          coinGeckoId: null,
        }),
      );

      await service.create(
        'user-1',
        makeCreateDto({ ticker: 'BTC', assetType: AssetType.CRYPTO }),
      );

      expect(mockCryptoRefresh.primeCacheForCoin).not.toHaveBeenCalled();
    });
  });
});
