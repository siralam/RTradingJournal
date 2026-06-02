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

  describe('reconcile (sweep step 1)', () => {
    it('creates rows for missing position symbols, deduped by key (first wins)', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([
        { key: 'AAPL', exchangeId: 'ex-us', currency: 'USD' },
        { key: '2330.TW', exchangeId: 'ex-tw', currency: 'TWD' },
        // Same symbol, conflicting exchange/currency → deduped to the first.
        { key: 'AAPL', exchangeId: 'ex-other', currency: 'EUR' },
      ]);

      await service.sweep();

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
      await service.sweep();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
    });

    it('the hourly cron path (sweep(false)) skips reconcile — fill only', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL' },
      ]);
      await service.sweep(false);
      // No Position scan in steady state — new positions self-register.
      expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
      // But it still fills pending names.
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('AAPL');
    });
  });

  describe('fill (sweep step 2)', () => {
    it('fetches a name for each pending (name IS NULL) row, bounded + oldest-first', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL' },
        { canonicalSymbol: 'MSFT' },
      ]);

      await service.sweep();

      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('AAPL');
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('MSFT');
      const findArg = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          {
            where: { name: null };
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

    it('a Yahoo miss (fetch returns false) does not throw, stays NULL, and stamps nameCheckedAt to rotate it back', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'OBSCURE' },
      ]);
      mockStockAsset.fetchAndStoreName.mockResolvedValue(false);

      await expect(service.sweep()).resolves.toBeUndefined();
      expect(mockStockAsset.fetchAndStoreName).toHaveBeenCalledWith('OBSCURE');
      // stamped so it sorts after never-checked rows next sweep — no name write
      const updateArg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          {
            where: { canonicalSymbol: { in: string[] } };
            data: { nameCheckedAt: Date };
          },
        ][]
      )[0][0];
      expect(updateArg.where).toEqual({ canonicalSymbol: { in: ['OBSCURE'] } });
      expect(updateArg.data.nameCheckedAt).toBeInstanceOf(Date);
    });

    it('does NOT stamp nameCheckedAt when every fetch succeeds (rows left the null set)', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL' },
      ]);
      mockStockAsset.fetchAndStoreName.mockResolvedValue(true);

      await service.sweep();
      expect(mockPrisma.stockAsset.updateMany).not.toHaveBeenCalled();
    });

    it('does nothing when no rows are pending', async () => {
      mockPrisma.stockAsset.findMany.mockResolvedValue([]);
      await service.sweep();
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

    const first = service.sweep(); // sets isProcessing synchronously
    const second = service.sweep(); // guard → returns immediately
    release();
    await Promise.all([first, second]);

    // reconcile's query ran only for the first sweep; the second was skipped.
    expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
