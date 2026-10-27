import { Test, TestingModule } from '@nestjs/testing';
import { StockAssetBackfillService } from './stock-asset-backfill.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockAssetService } from './stock-asset.service';
import { FinnhubProvider } from './providers/finnhub.provider';
import { FinnhubRateLimiterService } from './finnhub-rate-limiter.service';

const mockPrisma = {
  $queryRaw: jest.fn(),
  exchange: {
    findUnique: jest.fn(),
  },
  stockAsset: {
    createMany: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
};

const mockStockAsset = {
  fetchAndStoreName: jest.fn(),
};

const mockFinnhub = {
  isConfigured: true,
  listSymbols: jest.fn(),
};

// A taken rate-limit slot. `jest.clearAllMocks()` resets its `release` calls.
const SLOT = { release: jest.fn(), cancel: jest.fn() };

const mockRateLimiter = {
  tryConsume: jest.fn(),
};

describe('StockAssetBackfillService', () => {
  let service: StockAssetBackfillService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.exchange.findUnique.mockResolvedValue({
      id: 'ex-us',
      currency: 'USD',
    });
    mockPrisma.stockAsset.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.stockAsset.findMany.mockResolvedValue([]);
    mockPrisma.stockAsset.updateMany.mockResolvedValue({ count: 0 });
    mockStockAsset.fetchAndStoreName.mockResolvedValue(true);
    mockFinnhub.isConfigured = true;
    mockFinnhub.listSymbols.mockResolvedValue([]);
    mockRateLimiter.tryConsume.mockReturnValue(SLOT);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StockAssetBackfillService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: StockAssetService, useValue: mockStockAsset },
        { provide: FinnhubProvider, useValue: mockFinnhub },
        { provide: FinnhubRateLimiterService, useValue: mockRateLimiter },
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

  describe('enumerateUsUniverse (daily US universe)', () => {
    type CreateManyArg = {
      data: {
        canonicalSymbol: string;
        name: string | null;
        exchangeId: string | null;
        currency: string | null;
      }[];
      skipDuplicates: boolean;
    };
    const createManyArg = (call = 0): CreateManyArg =>
      (mockPrisma.stockAsset.createMany.mock.calls as [CreateManyArg][])[
        call
      ][0];

    it('filters to stock-like types, maps to US rows, and inserts with skipDuplicates', async () => {
      mockFinnhub.listSymbols.mockResolvedValue([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'Apple Inc',
          type: 'Common Stock',
          currency: 'USD',
          mic: 'XNGS',
        },
        {
          symbol: 'SPY',
          displaySymbol: 'SPY',
          description: '  SPDR S&P 500  ', // whitespace → trimmed
          type: 'ETP',
          currency: 'USD',
          mic: 'ARCX',
        },
        {
          symbol: 'NONAME',
          displaySymbol: 'NONAME',
          description: null, // nameless → still ingested (name=null)
          type: 'Common Stock',
          currency: 'USD',
          mic: 'XNYS',
        },
        {
          symbol: 'BOND1',
          displaySymbol: 'BOND1',
          description: 'Some Bond',
          type: 'Bond', // NOT stock-like → dropped
          currency: 'USD',
          mic: 'XNYS',
        },
      ]);
      mockPrisma.stockAsset.createMany.mockResolvedValue({ count: 3 });

      await service.enumerateUsUniverse();

      expect(mockRateLimiter.tryConsume).toHaveBeenCalledWith('bulk');
      expect(mockFinnhub.listSymbols).toHaveBeenCalledWith('US');
      const arg = createManyArg();
      expect(arg.skipDuplicates).toBe(true);
      expect(arg.data).toEqual([
        {
          canonicalSymbol: 'AAPL',
          name: 'Apple Inc',
          exchangeId: 'ex-us',
          currency: 'USD',
        },
        {
          canonicalSymbol: 'SPY',
          name: 'SPDR S&P 500', // trimmed
          exchangeId: 'ex-us',
          currency: 'USD', // from the US Exchange row, not the listing
        },
        {
          canonicalSymbol: 'NONAME',
          name: null, // nameless kept as the pending marker
          exchangeId: 'ex-us',
          currency: 'USD',
        },
      ]);
    });

    it('venue-corrects dotted listed rows to US, including null-venue rows (see symbol-venue.ts)', async () => {
      mockFinnhub.listSymbols.mockResolvedValue([
        {
          symbol: 'MKC.V', // NYSE class share the search write-through may have mis-filed as TSX Venture
          displaySymbol: 'MKC.V',
          description: 'McCormick & Co',
          type: 'Common Stock',
          currency: 'USD',
          mic: 'XNYS',
        },
        {
          symbol: 'AAPL', // bare — must NOT be part of the venue correction
          displaySymbol: 'AAPL',
          description: 'Apple Inc',
          type: 'Common Stock',
          currency: 'USD',
          mic: 'XNGS',
        },
      ]);
      mockPrisma.stockAsset.createMany.mockResolvedValue({ count: 0 });
      mockPrisma.stockAsset.updateMany.mockResolvedValue({ count: 1 });

      await service.enumerateUsUniverse();

      expect(mockPrisma.stockAsset.updateMany).toHaveBeenCalledTimes(1);
      const arg = (
        mockPrisma.stockAsset.updateMany.mock.calls as [
          {
            where: {
              canonicalSymbol: { in: string[] };
              OR: unknown[];
            };
            data: { exchangeId: string; currency: string };
          },
        ][]
      )[0][0];
      expect(arg.where.canonicalSymbol.in).toEqual(['MKC.V']); // dotted only
      // NULL-venue rows must be corrected too (Prisma `not` alone excludes NULL).
      expect(arg.where.OR).toEqual([
        { exchangeId: null },
        { exchangeId: { not: 'ex-us' } },
      ]);
      expect(arg.data).toEqual({ exchangeId: 'ex-us', currency: 'USD' });
    });

    it('makes no venue-correction query when the universe has no dotted symbols', async () => {
      mockFinnhub.listSymbols.mockResolvedValue([
        {
          symbol: 'AAPL',
          displaySymbol: 'AAPL',
          description: 'Apple Inc',
          type: 'Common Stock',
          currency: 'USD',
          mic: 'XNGS',
        },
      ]);
      mockPrisma.stockAsset.createMany.mockResolvedValue({ count: 1 });

      await service.enumerateUsUniverse();

      expect(mockPrisma.stockAsset.updateMany).not.toHaveBeenCalled();
    });

    it('skips (no fetch) when FINNHUB_API_KEY is not configured', async () => {
      mockFinnhub.isConfigured = false;

      await service.enumerateUsUniverse();

      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(mockFinnhub.listSymbols).not.toHaveBeenCalled();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
    });

    it('skips (no fetch) when the US Exchange row is not seeded', async () => {
      mockPrisma.exchange.findUnique.mockResolvedValue(null);

      await service.enumerateUsUniverse();

      expect(mockRateLimiter.tryConsume).not.toHaveBeenCalled();
      expect(mockFinnhub.listSymbols).not.toHaveBeenCalled();
    });

    it('does NOT fetch when no bulk slot frees within the bounded wait', async () => {
      jest.useFakeTimers({ now: new Date('2026-07-01T22:00:00.000Z') });
      mockRateLimiter.tryConsume.mockReturnValue(null); // lane never yields

      const pending = service.enumerateUsUniverse();
      // Drive the poll loop past the 2-minute deadline without ever granting.
      await jest.advanceTimersByTimeAsync(2 * 60_000 + 5_000);
      await pending;

      expect(mockFinnhub.listSymbols).not.toHaveBeenCalled();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();

      jest.useRealTimers();
    });

    it('does not insert when the fetch throws (best-effort, self-heals tomorrow)', async () => {
      mockFinnhub.listSymbols.mockRejectedValue(new Error('429'));

      await expect(service.enumerateUsUniverse()).resolves.toBeUndefined();
      expect(mockPrisma.stockAsset.createMany).not.toHaveBeenCalled();
    });

    it('chunks the insert so a large universe never overruns the bind-parameter ceiling', async () => {
      // 5001 stock-like listings → 2 createMany calls (chunk = 5000).
      const listings = Array.from({ length: 5001 }, (_, i) => ({
        symbol: `SYM${i}`,
        displaySymbol: `SYM${i}`,
        description: `Name ${i}`,
        type: 'Common Stock',
        currency: 'USD',
        mic: 'XNYS',
      }));
      mockFinnhub.listSymbols.mockResolvedValue(listings);
      mockPrisma.stockAsset.createMany.mockImplementation(
        (args: { data: unknown[] }) =>
          Promise.resolve({ count: args.data.length }),
      );

      await service.enumerateUsUniverse();

      expect(mockPrisma.stockAsset.createMany).toHaveBeenCalledTimes(2);
      expect(createManyArg(0).data).toHaveLength(5000);
      expect(createManyArg(1).data).toHaveLength(1);
    });

    const AAPL_LISTING = {
      symbol: 'AAPL',
      displaySymbol: 'AAPL',
      description: 'Apple Inc',
      type: 'Common Stock',
      currency: 'USD',
      mic: 'XNGS',
    };

    it('runs independently of a name-refresh sweep (own guard, not isProcessing)', async () => {
      // A hung sweep holds `isProcessing`; enumeration must NOT be blocked by it.
      let release!: () => void;
      mockPrisma.stockAsset.findMany.mockReturnValue(
        new Promise((resolve) => {
          release = () => resolve([]);
        }),
      );
      mockFinnhub.listSymbols.mockResolvedValue([AAPL_LISTING]);

      const sweep = service.sweep(STARTUP); // holds isProcessing (hung findMany)
      await service.enumerateUsUniverse(); // proceeds despite the running sweep
      release();
      await sweep;

      expect(mockFinnhub.listSymbols).toHaveBeenCalledWith('US');
      expect(mockPrisma.stockAsset.createMany).toHaveBeenCalled();
    });

    it('is re-entrancy-guarded — a concurrent enumeration is skipped', async () => {
      // Hang the first run's fetch so its `isEnumerating` flag stays set.
      let release!: (rows: unknown[]) => void;
      mockFinnhub.listSymbols.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );

      const first = service.enumerateUsUniverse();
      // Let `first` advance through findUnique + acquireBulkSlot to the hung fetch.
      await new Promise((r) => setImmediate(r));
      expect(mockFinnhub.listSymbols).toHaveBeenCalledTimes(1);

      // isEnumerating is still set (fetch hung) → the second run is skipped.
      await service.enumerateUsUniverse();
      expect(mockFinnhub.listSymbols).toHaveBeenCalledTimes(1);

      release([]);
      await first;
    });

    it('resets its guard after a successful run (a later enumeration runs again)', async () => {
      mockFinnhub.listSymbols.mockResolvedValue([AAPL_LISTING]);

      await service.enumerateUsUniverse();
      await service.enumerateUsUniverse(); // guard reset → runs again, not skipped

      expect(mockFinnhub.listSymbols).toHaveBeenCalledTimes(2);
    });

    it('acquires the bulk slot on a later poll when the lane is briefly busy', async () => {
      jest.useFakeTimers({ now: new Date('2026-07-01T22:00:00.000Z') });
      // Busy for the first two polls, then a slot frees.
      mockRateLimiter.tryConsume
        .mockReturnValueOnce(null)
        .mockReturnValueOnce(null)
        .mockReturnValue(SLOT);
      mockFinnhub.listSymbols.mockResolvedValue([AAPL_LISTING]);

      const pending = service.enumerateUsUniverse();
      await jest.advanceTimersByTimeAsync(3_000 * 2 + 100); // two 3s polls
      await pending;

      expect(mockFinnhub.listSymbols).toHaveBeenCalledWith('US');

      jest.useRealTimers();
    });
  });
});
