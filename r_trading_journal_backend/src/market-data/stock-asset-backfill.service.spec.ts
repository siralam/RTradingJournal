import { Test, TestingModule } from '@nestjs/testing';
import { StockAssetBackfillService } from './stock-asset-backfill.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from './stock-asset.service';

const mockPrisma = {
  $queryRaw: jest.fn(),
  stockAsset: {
    createMany: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockStockAsset = {
  fetchAndStoreName: jest.fn(),
};

describe('StockAssetBackfillService', () => {
  let service: StockAssetBackfillService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.stockAsset.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.stockAsset.findMany.mockResolvedValue([]);
    mockPrisma.stockAsset.updateMany.mockResolvedValue({ count: 0 });
    mockStockAsset.fetchAndStoreName.mockResolvedValue(true);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StockAssetBackfillService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: StockAssetService, useValue: mockStockAsset },
      ],
    }).compile();

    service = module.get<StockAssetBackfillService>(StockAssetBackfillService);
  });

  const STARTUP = { reconcile: true, refreshAll: false };
  const DAILY = { reconcile: true, refreshAll: true };

  describe('reconcile', () => {
    it('creates rows for missing position symbols, deduped by key (first wins)', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([
        { key: 'AAPL', exchangeId: 'ex-us', currency: 'USD' },
        { key: '2330.TW', exchangeId: 'ex-tw', currency: 'TWD' },
        // Same symbol, conflicting exchange/currency → deduped to the first.
        { key: 'AAPL', exchangeId: 'ex-other', currency: 'EUR' },
      ]);

      await service.sweep(STARTUP);

      expect(mockPrisma.stockAsset.createMany).toHaveBeenCalledTimes(1);
      const arg = (
        mockPrisma.stockAsset.createMany.mock.calls as [
          {
            data: {
              canonicalSymbol: string;
              exchangeId: string | null;
              currency: string | null;
            }[];
            skipDuplicates: boolean;
          },
        ][]
      )[0][0];
      // Idempotent against the concurrent synchronous create path.
      expect(arg.skipDuplicates).toBe(true);
      expect(arg.data).toEqual([
        { canonicalSymbol: 'AAPL', exchangeId: 'ex-us', currency: 'USD' },
        { canonicalSymbol: '2330.TW', exchangeId: 'ex-tw', currency: 'TWD' },
      ]);
    });

    it('writes nothing when there are no missing symbols (steady state)', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([]);
      await service.sweep(STARTUP);
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
    });

    it('skips reconcile when reconcile=false (fill/refresh-only path)', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL' },
      ]);
      await service.sweep({ reconcile: false, refreshAll: false });
      expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('AAPL');
    });
  });

  describe('processNames', () => {
    it('STARTUP/fill: re-checks only pending (name IS NULL) rows, bounded, never-checked first', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL' },
        { canonicalSymbol: 'MSFT' },
      ]);

      await service.sweep(STARTUP);

      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('AAPL');
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('MSFT');
      const findArg = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          {
            where: Record<string, unknown>;
            take: number;
            orderBy: { nameCheckedAt: { sort: 'asc'; nulls: 'first' } };
          },
        ][]
      )[0][0];
      expect(findArg.where).toEqual({ name: null });
      // never-attempted rows first, then least-recently-attempted (anti-starvation)
      expect(findArg.orderBy).toEqual({
        nameCheckedAt: { sort: 'asc', nulls: 'first' },
      });
      expect(typeof findArg.take).toBe('number');
    });

    it('DAILY/refreshAll: re-checks ALL rows (not just nulls) so a rename can propagate', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'FB' },
      ]);

      await service.sweep(DAILY);

      const findArg = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          { where: Record<string, unknown> },
        ][]
      )[0][0];
      // no name filter → already-named rows are re-fetched too.
      expect(findArg.where).toEqual({});
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('FB');
    });

    it('delegates stamping to fetchAndStoreName — the sweep itself never updateMany', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'OBSCURE' },
      ]);
      mockStockAsset.fetchAndStoreName.mockResolvedValue(false);

      await expect(service.sweep(STARTUP)).resolves.toBeUndefined();
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('OBSCURE');
      // nameCheckedAt rotation is fetchAndStoreName's responsibility now.
      expect(mockPrisma.stockAsset.updateMany).not.toHaveBeenCalled();
    });

    it('does nothing when no rows are pending', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([]);
      await service.sweep(STARTUP);
      expect(mockStockAsset.fetchAndStoreName).not.toHaveBeenCalled();
    });
  });

  it('is single-instance — a concurrent sweep is skipped while one is running', async () => {
    // Hang the fill step's query so the first sweep stays "in progress".
    let release!: () => void;
    mockPrisma.stockAsset.findMany.mockReturnValue(
      new Promise((resolve) => {
        release = () => resolve([]);
      }),
    );

    const first = service.sweep(STARTUP); // sets isProcessing synchronously
    const second = service.sweep(STARTUP); // guard → returns immediately
    release();
    await Promise.all([first, second]);

    // reconcile's query ran only for the first sweep; the second was skipped.
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
