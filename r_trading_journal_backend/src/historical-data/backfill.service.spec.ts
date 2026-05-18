import { Test, TestingModule } from '@nestjs/testing';
import { BackfillAssetClass, BackfillStatus } from '@prisma/client';
import { BackfillService } from './backfill.service';
import { PrismaService } from '../prisma/prisma.service';
import { FxBackfiller } from './fx-backfiller';
import { StockBackfiller } from './stock-backfiller';
import { CryptoBackfiller } from './crypto-backfiller';

const mockPrisma = {
  backfillState: {
    createMany: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
};

const mockFxBackfiller = {
  assetClass: BackfillAssetClass.FX,
  discoverKeys: jest.fn(),
  backfillKey: jest.fn(),
};

const mockStockBackfiller = {
  assetClass: BackfillAssetClass.STOCK,
  discoverKeys: jest.fn(),
  backfillKey: jest.fn(),
};

const mockCryptoBackfiller = {
  assetClass: BackfillAssetClass.CRYPTO,
  discoverKeys: jest.fn(),
  backfillKey: jest.fn(),
};

describe('BackfillService', () => {
  let service: BackfillService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.backfillState.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.backfillState.findMany.mockResolvedValue([]);
    mockPrisma.backfillState.update.mockResolvedValue({});
    mockStockBackfiller.discoverKeys.mockResolvedValue([]);
    mockCryptoBackfiller.discoverKeys.mockResolvedValue([]);
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        BackfillService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: FxBackfiller, useValue: mockFxBackfiller },
        { provide: StockBackfiller, useValue: mockStockBackfiller },
        { provide: CryptoBackfiller, useValue: mockCryptoBackfiller },
      ],
    }).compile();
    service = moduleRef.get(BackfillService);
  });

  it('enqueues newly discovered keys idempotently (skipDuplicates)', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue(['EUR', 'GBP']);
    await service.tick();
    expect(mockPrisma.backfillState.createMany).toHaveBeenCalledWith({
      data: [
        { assetClass: 'FX', key: 'EUR', status: BackfillStatus.PENDING },
        { assetClass: 'FX', key: 'GBP', status: BackfillStatus.PENDING },
      ],
      skipDuplicates: true,
    });
  });

  it('marks DONE with watermarks on a successful non-exhausted backfill', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([
      { assetClass: BackfillAssetClass.FX, key: 'EUR' },
    ]);
    const earliest = new Date('2000-01-03T00:00:00.000Z');
    const latest = new Date('2024-01-01T00:00:00.000Z');
    mockFxBackfiller.backfillKey.mockResolvedValue({
      earliestFilled: earliest,
      latestFilled: latest,
      exhausted: false,
    });

    await service.tick();

    expect(mockPrisma.backfillState.update).toHaveBeenLastCalledWith({
      where: { assetClass_key: { assetClass: 'FX', key: 'EUR' } },
      data: {
        status: BackfillStatus.DONE,
        earliestFilled: earliest,
        latestFilled: latest,
        lastError: null,
      },
    });
  });

  it('marks EXHAUSTED when the provider horizon is reached', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([
      { assetClass: BackfillAssetClass.FX, key: 'TWD' },
    ]);
    mockFxBackfiller.backfillKey.mockResolvedValue({
      earliestFilled: new Date('2010-05-01T00:00:00.000Z'),
      latestFilled: new Date('2024-01-01T00:00:00.000Z'),
      exhausted: true,
    });

    await service.tick();

    const calls = mockPrisma.backfillState.update.mock.calls as Array<
      [{ data: { status: BackfillStatus } }]
    >;
    expect(calls[calls.length - 1][0].data.status).toBe(
      BackfillStatus.EXHAUSTED,
    );
  });

  it('returns a failed key to PENDING and records the error', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([
      { assetClass: BackfillAssetClass.FX, key: 'EUR' },
    ]);
    mockFxBackfiller.backfillKey.mockRejectedValue(new Error('provider 500'));

    await service.tick();

    expect(mockPrisma.backfillState.update).toHaveBeenLastCalledWith({
      where: { assetClass_key: { assetClass: 'FX', key: 'EUR' } },
      data: { status: BackfillStatus.PENDING, lastError: 'provider 500' },
    });
  });

  it('dispatches a CRYPTO row to the crypto backfiller', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([
      {
        assetClass: BackfillAssetClass.CRYPTO,
        key: 'btc-asset-id',
        earliestFilled: null,
        latestFilled: null,
      },
    ]);
    mockCryptoBackfiller.backfillKey.mockResolvedValue({
      earliestFilled: new Date('2013-01-01T00:00:00.000Z'),
      latestFilled: new Date('2024-01-01T00:00:00.000Z'),
      exhausted: true,
    });

    await service.tick();

    expect(mockCryptoBackfiller.backfillKey).toHaveBeenCalledWith(
      'btc-asset-id',
      { earliestFilled: null, latestFilled: null },
    );
    const calls = mockPrisma.backfillState.update.mock.calls as Array<
      [{ data: { status: BackfillStatus } }]
    >;
    expect(calls[calls.length - 1][0].data.status).toBe(
      BackfillStatus.EXHAUSTED,
    );
  });

  it('claims PENDING and stale IN_PROGRESS rows (crash recovery)', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([]);

    await service.tick();

    const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
      [
        {
          where: {
            OR: [
              { status: BackfillStatus },
              { status: BackfillStatus; updatedAt: { lt: Date } },
            ];
          };
        },
      ]
    >;
    const where = calls[0][0].where;
    expect(where.OR[0]).toEqual({ status: BackfillStatus.PENDING });
    expect(where.OR[1].status).toBe(BackfillStatus.IN_PROGRESS);
    expect(where.OR[1].updatedAt.lt).toBeInstanceOf(Date);
  });

  it('processes a reclaimed stale IN_PROGRESS row', async () => {
    mockFxBackfiller.discoverKeys.mockResolvedValue([]);
    mockPrisma.backfillState.findMany.mockResolvedValue([
      {
        assetClass: BackfillAssetClass.FX,
        key: 'EUR',
        status: BackfillStatus.IN_PROGRESS,
        earliestFilled: null,
        latestFilled: null,
      },
    ]);
    mockFxBackfiller.backfillKey.mockResolvedValue({
      earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
      latestFilled: new Date('2024-01-01T00:00:00.000Z'),
      exhausted: false,
    });

    await service.tick();

    expect(mockFxBackfiller.backfillKey).toHaveBeenCalledWith('EUR', {
      earliestFilled: null,
      latestFilled: null,
    });
  });

  describe('stock backfill off-hours gating', () => {
    afterEach(() => jest.useRealTimers());

    type WhereArg = {
      where: { assetClass?: { not: BackfillAssetClass } };
    };

    it('excludes STOCK from the claim query while the US market is open (no FX/CRYPTO starvation)', async () => {
      // 2024-01-03 15:00 UTC — Wednesday, NYSE window open.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 15)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [WhereArg]
      >;
      // The exclusion is at the query layer so the bounded batch budget is
      // spent on workable FX/CRYPTO rows, never wasted on skipped STOCK rows.
      expect(calls[0][0].where.assetClass).toEqual({
        not: BackfillAssetClass.STOCK,
      });
    });

    it('does NOT restrict assetClass off-hours (US market closed)', async () => {
      // 2024-01-03 02:00 UTC — Wednesday, NYSE closed.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([
        {
          assetClass: BackfillAssetClass.STOCK,
          key: 'AAPL',
          earliestFilled: null,
          latestFilled: null,
        },
      ]);
      mockStockBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: new Date('2024-01-01T00:00:00.000Z'),
        exhausted: false,
      });

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [WhereArg]
      >;
      expect(calls[0][0].where.assetClass).toBeUndefined();
      expect(mockStockBackfiller.backfillKey).toHaveBeenCalledWith('AAPL', {
        earliestFilled: null,
        latestFilled: null,
      });
    });

    it('still drains FX while the US market is open (STOCK deferred at query layer)', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 15)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      // The real query would have excluded STOCK; the mock returns only the
      // FX row the filtered query yields.
      mockPrisma.backfillState.findMany.mockResolvedValue([
        {
          assetClass: BackfillAssetClass.FX,
          key: 'EUR',
          earliestFilled: null,
          latestFilled: null,
        },
      ]);
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: new Date('2024-01-01T00:00:00.000Z'),
        exhausted: false,
      });

      await service.tick();

      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledWith('EUR', {
        earliestFilled: null,
        latestFilled: null,
      });
    });
  });
});
