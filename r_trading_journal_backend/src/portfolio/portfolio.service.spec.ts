import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PortfolioService } from './portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { NavHistoryService } from './nav-history.service';

const D = (s: string | number) => new Prisma.Decimal(s);

const mockPrisma = {
  portfolio: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findUniqueOrThrow: jest.fn(),
  },
  position: {
    findMany: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
  $queryRaw: jest.fn(),
  balance: {
    findMany: jest.fn(),
  },
  transaction: {
    findMany: jest.fn(),
  },
  cashflow: {
    findMany: jest.fn(),
  },
};

const mockMarketData = {
  getBatchPrices: jest.fn(),
  getFXRates: jest.fn(),
};

const mockNavHistory = {
  getNavOnDate: jest.fn(),
};

function makePortfolio(overrides: Record<string, unknown> = {}) {
  return {
    id: 'portfolio-1',
    userId: 'user-1',
    name: 'default',
    currency: 'USD',
    rPercentage: D('1.0'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makePositionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pos-1',
    portfolioId: 'portfolio-1',
    ticker: 'AAPL',
    assetType: 'STOCK',
    exchange: 'NASDAQ',
    currency: 'USD',
    entryDate: new Date('2026-02-01T00:00:00.000Z'),
    exitDate: null,
    initialStopLoss: null,
    currentStopLoss: null,
    tags: [] as string[],
    remarks: null as string | null,
    cryptoAssetId: null,
    exchangeId: 'ex-us',
    canonicalSymbol: 'AAPL',
    currentQuantity: D(10),
    averageEntryPrice: D(150),
    realisedPnl: D(0),
    lastTransactionDate: new Date('2026-02-01T00:00:00.000Z'),
    deletedAt: null,
    createdAt: new Date('2026-02-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeBalance(currency: string, amount: string | number) {
  return {
    id: `bal-${currency}`,
    portfolioId: 'portfolio-1',
    currency,
    amount: D(amount),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('PortfolioService', () => {
  let service: PortfolioService;

  beforeEach(async () => {
    jest.clearAllMocks();
    // Default: empty portfolio. Each test overrides as needed.
    mockPrisma.portfolio.findUnique.mockResolvedValue(makePortfolio());
    mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue(makePortfolio());
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.balance.findMany.mockResolvedValue([]);
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    mockPrisma.position.count.mockResolvedValue(0);
    mockPrisma.position.groupBy.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockMarketData.getBatchPrices.mockResolvedValue({});
    mockMarketData.getFXRates.mockResolvedValue({ rates: { USD: 1 } });
    // Default: 1 Jan NAV is a §6.3 gap → ytdReturn falls back to "0" and no
    // XIRR is computed, so it never perturbs unrelated metrics assertions.
    mockNavHistory.getNavOnDate.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MarketDataService, useValue: mockMarketData },
        { provide: NavHistoryService, useValue: mockNavHistory },
      ],
    }).compile();

    service = module.get<PortfolioService>(PortfolioService);
  });

  // ─── getDefaultPortfolioId (resolver + LRU cache) ───────────────────────────

  describe('getDefaultPortfolioId', () => {
    it('returns the default portfolio id and caches it', async () => {
      mockPrisma.portfolio.findFirst.mockResolvedValue({ id: 'p-1' });

      const a = await service.getDefaultPortfolioId('u-1');
      const b = await service.getDefaultPortfolioId('u-1');
      expect(a).toBe('p-1');
      expect(b).toBe('p-1');
      // Second call hits cache — only one DB roundtrip.
      expect(mockPrisma.portfolio.findFirst).toHaveBeenCalledTimes(1);
    });

    it('throws NotFoundException when the user has no default portfolio', async () => {
      mockPrisma.portfolio.findFirst.mockResolvedValue(null);
      await expect(service.getDefaultPortfolioId('u-99')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('invalidate() forces a fresh DB lookup on next call', async () => {
      mockPrisma.portfolio.findFirst.mockResolvedValue({ id: 'p-1' });
      await service.getDefaultPortfolioId('u-1');
      service.invalidateDefaultPortfolioCache('u-1');
      await service.getDefaultPortfolioId('u-1');
      expect(mockPrisma.portfolio.findFirst).toHaveBeenCalledTimes(2);
    });

    it('refetches from DB after the 1h TTL expires', async () => {
      mockPrisma.portfolio.findFirst.mockResolvedValue({ id: 'p-1' });
      const nowSpy = jest.spyOn(Date, 'now');
      nowSpy.mockReturnValue(1_000_000);
      await service.getDefaultPortfolioId('u-1');

      // Within TTL → still cached.
      nowSpy.mockReturnValue(1_000_000 + 30 * 60 * 1000);
      await service.getDefaultPortfolioId('u-1');
      expect(mockPrisma.portfolio.findFirst).toHaveBeenCalledTimes(1);

      // Past TTL → DB hit.
      nowSpy.mockReturnValue(1_000_000 + 61 * 60 * 1000);
      await service.getDefaultPortfolioId('u-1');
      expect(mockPrisma.portfolio.findFirst).toHaveBeenCalledTimes(2);

      nowSpy.mockRestore();
    });
  });

  // ─── getOpenPositions ──────────────────────────────────────────────────────

  describe('getOpenPositions', () => {
    it('returns [] when the portfolio has no open positions', async () => {
      const result = await service.getOpenPositions('portfolio-1');
      expect(result).toEqual([]);
      // Defensive: should not call market-data when there are no tickers.
      expect(mockMarketData.getBatchPrices).not.toHaveBeenCalled();
    });

    it('builds an enriched view with NAV-aware percentOfNav', async () => {
      // Open: AAPL × 10 @ avg 100, current price 120 → marketValue 1200 USD.
      // Cash: 800 USD. NAV = 1200 + 800 = 2000. percentOfNav for AAPL = 60.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          realisedPnl: D(0),
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 120 });

      const result = await service.getOpenPositions('portfolio-1');
      expect(result).toHaveLength(1);
      const aapl = result[0];
      expect(aapl.id).toBe('pos-1');
      expect(aapl.marketValue.toString()).toBe('1200');
      expect(aapl.marketValueInBase.toString()).toBe('1200');
      // unrealised = 1200 - (10 × 100) = 200; total = 200 + 0 realised
      expect(aapl.unrealisedPnl.toString()).toBe('200');
      expect(aapl.totalPnl.toString()).toBe('200');
      // 1200 / 2000 × 100 = 60
      expect(aapl.percentOfNav.toString()).toBe('60');
      expect(aapl.isOpen).toBe(true);
    });

    it('filters out archived positions (deletedAt) and closed positions (currentQuantity = 0)', async () => {
      await service.getOpenPositions('portfolio-1');
      const findManyArg = (
        mockPrisma.position.findMany.mock.calls as [
          { where: Record<string, unknown> },
        ][]
      )[0][0];
      expect(findManyArg.where).toMatchObject({
        portfolioId: 'portfolio-1',
        deletedAt: null,
        currentQuantity: { not: 0 },
      });
    });

    it('FX-converts marketValueInBase using the position currency rate', async () => {
      // Open: 2828.HK × 100 @ avg 50 HKD, current price 60 HKD → marketValue
      // 6000 HKD. FX HKD→USD = 0.13 → marketValueInBase 780 USD.
      mockPrisma.portfolio.findUnique.mockResolvedValue(makePortfolio());
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-hk',
          ticker: '2828',
          currency: 'HKD',
          currentQuantity: D(100),
          averageEntryPrice: D(50),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ '2828': 60 });
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.marketValue.toString()).toBe('6000');
      expect(pos.marketValueInBase.toString()).toBe('780');
    });

    it('handles missing current price (Redis miss) → marketValue=0, percentOfNav=0', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      // No price returned for AAPL.
      mockMarketData.getBatchPrices.mockResolvedValue({});

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.currentPrice).toBeNull();
      expect(pos.marketValue.toString()).toBe('0');
      expect(pos.percentOfNav.toString()).toBe('0');
      // unrealisedPnl is 0 when currentPrice is null
      expect(pos.unrealisedPnl.toString()).toBe('0');
    });

    it('multi-position-per-ticker: two open positions on the same ticker each appear independently', async () => {
      // The legacy ticker-keyed buildPositions silently merged these. The new
      // positionId-keyed flow must surface both.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-aapl-long',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
        makePositionRow({
          id: 'pos-aapl-swing',
          ticker: 'AAPL',
          currentQuantity: D(5),
          averageEntryPrice: D(140),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 150 });

      const result = await service.getOpenPositions('portfolio-1');
      expect(result.map((p) => p.id).sort()).toEqual([
        'pos-aapl-long',
        'pos-aapl-swing',
      ]);
    });

    it('uses cryptoAssetId price keys so same-symbol crypto assets do not share prices', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-native-btc',
          ticker: 'BTC',
          assetType: 'CRYPTO',
          cryptoAssetId: 'crypto-bitcoin',
          currentQuantity: D(1),
          averageEntryPrice: D(90000),
        }),
        makePositionRow({
          id: 'pos-token-btc',
          ticker: 'BTC',
          assetType: 'CRYPTO',
          cryptoAssetId: 'crypto-btc-token',
          currentQuantity: D(1000),
          averageEntryPrice: D('0.005'),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({
        'crypto-bitcoin': 95000,
        'crypto-btc-token': 0.01,
      });

      const result = await service.getOpenPositions('portfolio-1');
      const native = result.find((p) => p.id === 'pos-native-btc');
      const token = result.find((p) => p.id === 'pos-token-btc');

      expect(native?.currentPrice?.toString()).toBe('95000');
      expect(native?.marketValue.toString()).toBe('95000');
      expect(token?.currentPrice?.toString()).toBe('0.01');
      expect(token?.marketValue.toString()).toBe('10');
      expect(mockMarketData.getBatchPrices).toHaveBeenCalledWith([
        {
          ticker: 'BTC',
          assetType: 'CRYPTO',
          canonicalSymbol: 'AAPL',
          cryptoAssetId: 'crypto-bitcoin',
        },
        {
          ticker: 'BTC',
          assetType: 'CRYPTO',
          canonicalSymbol: 'AAPL',
          cryptoAssetId: 'crypto-btc-token',
        },
      ]);
    });

    it('throws ServiceUnavailableException with FX_RATES_UNAVAILABLE when getFXRates rejects', async () => {
      mockMarketData.getFXRates.mockRejectedValue(new Error('boom'));
      mockPrisma.position.findMany.mockResolvedValue([
        // A non-base-currency position forces the FX fetch.
        makePositionRow({ id: 'pos-hk', currency: 'HKD' }),
      ]);

      await expect(service.getOpenPositions('portfolio-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('throws ServiceUnavailableException with FX_RATES_UNAVAILABLE when a non-base currency is missing from the FX response', async () => {
      // Provider returns base USD but omits JPY — without the strict check,
      // JPY positions would silently be valued as if 1 JPY = 1 USD.
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({ id: 'pos-jp', currency: 'JPY' }),
      ]);

      await expect(service.getOpenPositions('portfolio-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it('skips FX fetch when only the base currency is in play (single-currency users unaffected by FX outages)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currency: 'USD',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 110 });
      // Even if the FX provider is down…
      mockMarketData.getFXRates.mockRejectedValue(new Error('FX down'));

      // …the request still succeeds because no FX is needed.
      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.marketValueInBase.toString()).toBe('1100');
      expect(mockMarketData.getFXRates).not.toHaveBeenCalled();
    });

    it('handles short positions: signed quantity × averageEntryPrice → signed totalCost', async () => {
      // Short 10 AAPL at avg 100; current price 90 → mark-to-market gain.
      // Reconstructed totalCost = -10 × 100 = -1000 (negative, matches calculator).
      // marketValue = -10 × 90 = -900.
      // unrealisedPnl = -900 − (-1000) = 100. Profit when price drops.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-short',
          ticker: 'AAPL',
          currentQuantity: D(-10),
          averageEntryPrice: D(100),
          realisedPnl: D(0),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 90 });

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.quantity.toString()).toBe('-10');
      expect(pos.marketValue.toString()).toBe('-900');
      expect(pos.unrealisedPnl.toString()).toBe('100');
      expect(pos.totalPnl.toString()).toBe('100');
      expect(pos.isOpen).toBe(true);
    });

    it('rPercentage = 0 produces null sizeR / riskInR (no division-by-zero)', async () => {
      mockPrisma.portfolio.findUnique.mockResolvedValue(
        makePortfolio({ rPercentage: D(0) }),
      );
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          initialStopLoss: D(90),
          currentStopLoss: D(95),
        }),
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          id: 't1',
          positionId: 'pos-1',
          type: 'BUY',
          ticker: 'AAPL',
          assetType: 'STOCK',
          date: new Date('2026-02-01T00:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
          tags: [],
          remarks: null,
          deletedAt: null,
          createdAt: new Date('2026-02-01T00:00:00.000Z'),
          portfolioId: 'portfolio-1',
        },
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 105 });

      const [pos] = await service.getOpenPositions('portfolio-1');
      // computeRValue(nav, 0) = 0 → both R-derived fields short-circuit to null.
      expect(pos.positionSizeInR).toBeNull();
      expect(pos.riskInR).toBeNull();
    });

    it('uses initialEntry from the first BUY/SELL transaction for sizeR', async () => {
      // initialEntry is the price of the earliest BUY, even when avgEntry has
      // since shifted. positionSizeInR formula: (initialEntry - initialStopLoss)
      // × quantity × fxRate / rValue.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(110),
          initialStopLoss: D(90),
        }),
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          id: 't1',
          positionId: 'pos-1',
          type: 'BUY',
          ticker: 'AAPL',
          assetType: 'STOCK',
          date: new Date('2026-02-01T00:00:00.000Z'),
          quantity: D(10),
          price: D(100), // initialEntry
          fees: D(0),
          amount: D(0),
          tags: [],
          remarks: null,
          deletedAt: null,
          createdAt: new Date('2026-02-01T00:00:00.000Z'),
          portfolioId: 'portfolio-1',
        },
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1000)]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 110 });

      const [pos] = await service.getOpenPositions('portfolio-1');
      // initialEntry should be 100 (from t1), not 110 (avgEntry)
      expect(pos.initialEntry?.toString()).toBe('100');
      // rValue = NAV × 1% / 100 = (10×110 + 1000) × 0.01 = 21
      // positionSizeInR = (100 − 90) × 10 / 21 ≈ 4.7619...
      expect(pos.positionSizeInR).not.toBeNull();
    });
  });

  // ─── getClosedPositions ────────────────────────────────────────────────────

  describe('getClosedPositions', () => {
    it('sorts realisedPnl via the FxRate raw-query path in base currency', async () => {
      // realisedPnl bypasses the Prisma orderBy path: it resolves the
      // portfolio's base currency, runs a $queryRaw JOIN against FxRate to
      // order by base-currency P&L, then re-fetches typed rows by id.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue(
        makePortfolio({ currency: 'usd' }),
      );
      mockPrisma.$queryRaw.mockResolvedValue([
        { id: 'b', total_count: BigInt(30) },
        { id: 'a', total_count: BigInt(30) },
      ]);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({ id: 'a', currentQuantity: D(0) }),
        makePositionRow({ id: 'b', currentQuantity: D(0) }),
      ]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'realisedPnl',
        'desc',
        2,
        25,
      );

      // base currency resolved from the portfolio row
      expect(mockPrisma.portfolio.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'portfolio-1' },
        select: { currency: true },
      });
      // raw query drove ordering; the Prisma count/orderBy path is skipped
      expect(mockPrisma.$queryRaw).toHaveBeenCalled();
      expect(mockPrisma.position.count).not.toHaveBeenCalled();

      // typed rows re-fetched only for the page ids, in raw-query order
      const findManyArgs = (
        mockPrisma.position.findMany.mock.calls as [
          { where: { id: { in: string[] } } },
        ][]
      )[0][0];
      expect(findManyArgs.where).toEqual({ id: { in: ['b', 'a'] } });
      expect(result.positions.map((p) => p.id)).toEqual(['b', 'a']);

      // pagination derived from the window COUNT(*) total_count
      expect(result.pagination).toEqual({
        page: 2,
        pageSize: 25,
        totalItems: 30,
        totalPages: 2,
      });
    });

    it('returns empty results when the realisedPnl raw query finds no rows', async () => {
      mockPrisma.$queryRaw.mockResolvedValue([]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'realisedPnl',
        'desc',
        1,
        25,
      );

      expect(mockPrisma.position.findMany).not.toHaveBeenCalled();
      expect(result.positions).toEqual([]);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 25,
        totalItems: 0,
        totalPages: 1,
      });
    });

    it('applies case-insensitive search before counting and pagination', async () => {
      mockPrisma.position.count.mockResolvedValue(1);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'crypto-1',
          assetType: 'CRYPTO',
          currentQuantity: D(0),
        }),
      ]);

      await service.getClosedPositions(
        'portfolio-1',
        'lastTransactionDate',
        'desc',
        1,
        50,
        'cry',
      );

      const where = (
        mockPrisma.position.count.mock.calls as [
          { where: Prisma.PositionWhereInput },
        ][]
      )[0][0].where;
      expect(where).toMatchObject({
        portfolioId: 'portfolio-1',
        deletedAt: null,
        currentQuantity: 0,
        lastTransactionDate: { not: null },
        OR: [
          { ticker: { contains: 'cry', mode: 'insensitive' } },
          { assetType: { in: ['CRYPTO'] } },
          { remarks: { contains: 'cry', mode: 'insensitive' } },
        ],
      });

      const findManyArgs = (
        mockPrisma.position.findMany.mock.calls as [
          { where: Prisma.PositionWhereInput },
        ][]
      )[0][0];
      expect(findManyArgs.where).toEqual(where);
    });

    it('returns the rows + pagination metadata', async () => {
      mockPrisma.position.count.mockResolvedValue(7);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({ id: 'a', currentQuantity: D(0) }),
        makePositionRow({ id: 'b', currentQuantity: D(0) }),
      ]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'lastTransactionDate',
        'desc',
        1,
        50,
      );

      expect(result.positions.map((p) => p.id)).toEqual(['a', 'b']);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 50,
        totalItems: 7,
        totalPages: 1,
      });
    });

    it('returns at least 1 totalPage even when totalItems is 0', async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.position.findMany.mockResolvedValue([]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'asc',
        1,
        50,
      );
      expect(result.pagination.totalPages).toBe(1);
    });
  });

  // ─── getPortfolioMetrics ────────────────────────────────────────────────────

  describe('getPortfolioMetrics', () => {
    it('returns zero metrics for a fresh portfolio with no positions and no balances', async () => {
      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.nav.toString()).toBe('0');
      expect(m.cashBalance.toString()).toBe('0');
      expect(m.marketExposure.toString()).toBe('0');
      expect(m.totalPnl.toString()).toBe('0');
      expect(m.xirr.toString()).toBe('0');
      expect(m.projectedAnnualReturn.toString()).toBe('0');
    });

    it('cashBalance = Σ Balance × FX (multi-currency)', async () => {
      // 1000 USD + 500 HKD with FX HKD→USD = 0.13 → cashBalance = 1000 + 65 = 1065.
      mockPrisma.balance.findMany.mockResolvedValue([
        makeBalance('USD', 1000),
        makeBalance('HKD', 500),
      ]);
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.cashBalance.toString()).toBe('1065');
      // No positions → marketExposure 0, NAV = cashBalance
      expect(m.marketExposure.toString()).toBe('0');
      expect(m.nav.toString()).toBe('1065');
    });

    it('NAV = cashBalance + Σ open marketValueInBase', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 120 });
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      // marketExposure = 10 × 120 = 1200
      // NAV = 500 + 1200 = 1700
      expect(m.marketExposure.toString()).toBe('1200');
      expect(m.nav.toString()).toBe('1700');
    });

    it('totalPnl folds open totalPnl + closed realisedPnl + PROFIT − COST (FX-converted)', async () => {
      // Open: AAPL × 10 @ avg 100, price 120 → totalPnl 200 USD.
      // Closed sums: USD 50, HKD 1000 (FX 0.13) → 50 + 130 = 180.
      // PROFIT 25 USD + COST 5 USD → +20.
      // totalPnl = 200 + 180 + 20 = 400.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 120 });
      mockPrisma.position.groupBy.mockResolvedValue([
        { currency: 'USD', _sum: { realisedPnl: D(50) } },
        { currency: 'HKD', _sum: { realisedPnl: D(1000) } },
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        { type: 'PROFIT', currency: 'USD', amount: D(25) },
        { type: 'COST', currency: 'USD', amount: D(5) },
      ]);
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.totalPnl.toString()).toBe('400');
    });

    it('does NOT pull DIVIDEND/OTHERS cashflows into totalPnl (already in Position.realisedPnl)', async () => {
      // Even if the cashflow table somehow contains DIVIDEND/OTHERS rows
      // (it shouldn't — those belong on Transaction), the metrics query must
      // only filter PROFIT/COST/DEPOSIT/WITHDRAWAL.
      await service.getPortfolioMetrics('portfolio-1');

      const cashflowQueryWhere = (
        mockPrisma.cashflow.findMany.mock.calls as [
          { where: { type: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(cashflowQueryWhere.type.in).toEqual([
        'PROFIT',
        'COST',
        'DEPOSIT',
        'WITHDRAWAL',
      ]);
      expect(cashflowQueryWhere.type.in).not.toContain('DIVIDEND');
      expect(cashflowQueryWhere.type.in).not.toContain('OTHERS');
    });

    it('XIRR ≈ 0 when NAV equals deposited capital with no time decay', async () => {
      // Deposit 1000 one year ago (365 days), NAV 1000 today → no return → XIRR ≈ 0.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1000)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(Math.abs(parseFloat(m.xirr.toString()))).toBeLessThan(1e-4);
      jest.useRealTimers();
    });

    it('XIRR is 0 when there are no DEPOSIT/WITHDRAWAL cashflows (undefined → fallback)', async () => {
      // With no external flows the series has no sign change → calculator
      // returns null → service surfaces 0 to the API.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.xirr.toString()).toBe('0');
      expect(m.projectedAnnualReturn.toString()).toBe('0');
    });

    it('XIRR ≈ 50% when NAV grew from 1000 → 1500 over one year', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(parseFloat(m.xirr.toString())).toBeCloseTo(50, 4);
      jest.useRealTimers();
    });

    it('XIRR uses cashflow dates (annualises sub-year returns)', async () => {
      // Deposit 1000 six months ago, NAV 1100 today → XIRR ≈ (1.10)^2 − 1 = 21%.
      jest.useFakeTimers().setSystemTime(new Date('2024-12-31T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2024-07-02T00:00:00.000Z'), // 182 days before "now"
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      const expected = (Math.pow(1.1, 365 / 182) - 1) * 100;
      expect(parseFloat(m.xirr.toString())).toBeCloseTo(expected, 2);
      // "now" is 2024-12-31, so the projected-annual-return terminal anchor
      // (this year's 31 Dec) coincides with today → identical to xirr here.
      expect(parseFloat(m.projectedAnnualReturn.toString())).toBeCloseTo(
        expected,
        2,
      );
      jest.useRealTimers();
    });

    it('projectedAnnualReturn dates terminal NAV at this year-end, deflating short-horizon XIRR', async () => {
      // Mirrors the admin@admin.com case: ~9% earned in ~4.5 months.
      // Terminal-today XIRR annualises that to ~27%; pinning the NAV at
      // 2026-12-31 stretches the horizon to ~1 year so it reads as ~9%.
      jest.useFakeTimers().setSystemTime(new Date('2026-05-16T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([
        makeBalance('USD', 3563766.63),
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(3090000),
          date: new Date('2025-12-31T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(45000),
          date: new Date('2026-01-31T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(45000),
          date: new Date('2026-02-28T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(45000),
          date: new Date('2026-03-31T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(45000),
          date: new Date('2026-04-30T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      // Short-horizon (terminal = today) annualisation is the inflated number.
      expect(parseFloat(m.xirr.toString())).toBeGreaterThan(25);
      // Year-end-anchored projection ≈ the realised ~9%, well below xirr.
      const p = parseFloat(m.projectedAnnualReturn.toString());
      expect(p).toBeGreaterThan(8);
      expect(p).toBeLessThan(10);
      jest.useRealTimers();
    });

    it('ytdReturn falls back to "0" when 1 Jan NAV is a §6.3 gap (never fabricated)', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-02-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(null); // gap

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturn.toString()).toBe('0');
      // Opening snapshot is the *prior* year's 31 Dec close (windowed-return
      // baseline invariant), not the current year's 1 Jan.
      expect(mockNavHistory.getNavOnDate).toHaveBeenCalledWith(
        'portfolio-1',
        '2025-12-31',
      );
      jest.useRealTimers();
    });

    it('ytdReturn measures growth from the prior-year-end opening NAV (mature account)', async () => {
      // Opening NAV 1000 @ prior 31 Dec close, no intra-year external flows,
      // live NAV 1100 mid-year → annualised YTD ≈ (1100/1000)^(365/diff) − 1,
      // the horizon dated 1 Jan → now.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      const diff =
        (Date.parse('2026-07-02T00:00:00Z') -
          Date.parse('2026-01-01T00:00:00Z')) /
        86_400_000;
      const expected = (Math.pow(1.1, 365 / diff) - 1) * 100;
      expect(parseFloat(m.ytdReturn.toString())).toBeCloseTo(expected, 2);
      jest.useRealTimers();
    });

    it('ytdReturn skips a zero opening NAV (account younger than this year → flows + terminal only)', async () => {
      // Opening NAV is a genuine real-0 (no holdings/cash at prior year-end).
      // A single intra-year deposit + terminal NAV must still produce the
      // correct YTD — identical to xirr for a sub-1-year account.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      const diff =
        (Date.parse('2026-07-02T00:00:00Z') -
          Date.parse('2026-01-01T00:00:00Z')) /
        86_400_000;
      const expected = (Math.pow(1.1, 365 / diff) - 1) * 100;
      expect(parseFloat(m.ytdReturn.toString())).toBeCloseTo(expected, 2);
      // Same series as xirr here (one deposit this year + terminal NAV).
      expect(parseFloat(m.ytdReturn.toString())).toBeCloseTo(
        parseFloat(m.xirr.toString()),
        4,
      );
      jest.useRealTimers();
    });

    it('ytdReturn counts a 1-Jan deposit exactly once (prior-year opening holds no current-year events)', async () => {
      // The opening snapshot is the prior 31 Dec close, which contains zero
      // current-year events — so a New-Year's-Day deposit is a clean intra-
      // year contribution counted exactly once, never absorbed into opening
      // and never doubled. Series: −1000 opening + −500 deposit (both at the
      // 1 Jan boundary) + 1100 terminal → r = (1100/1500)^(365/diff) − 1.
      // A double-count would make it (1100/2000)^… and fail this assertion.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(500),
          date: new Date('2026-01-01T00:00:00.000Z'), // on the 1 Jan boundary
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      const diff =
        (Date.parse('2026-07-02T00:00:00Z') -
          Date.parse('2026-01-01T00:00:00Z')) /
        86_400_000;
      const expected = (Math.pow(1100 / 1500, 365 / diff) - 1) * 100;
      expect(parseFloat(m.ytdReturn.toString())).toBeCloseTo(expected, 2);
      jest.useRealTimers();
    });

    it('ytdReturn is "-100" on a total loss (opening capital, live NAV 0)', async () => {
      // Started the year with 1000 (prior-year-end opening), lost everything:
      // live NAV 0 → terminal flow skipped, series = [{-1000 @ 1 Jan}] (all
      // negative) → resolveXirr's total-loss branch surfaces -100, not a
      // misleading "0". Locks the DTO/docs-promised "-100" YTD fallback and
      // its (intended) coupling to the live NAV.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 0)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturn.toString()).toBe('-100');
      jest.useRealTimers();
    });

    it('ytdReturn excludes external flows dated before this 1 Jan', async () => {
      // A deposit from a prior year must NOT enter the YTD series — pre-year
      // capital is represented solely by the prior-year-end opening NAV.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(5000),
          date: new Date('2024-03-01T00:00:00.000Z'), // prior year
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      // If the 2024 deposit leaked in, the series would be dominated by -5000
      // and the rate would swing sharply negative. Excluded → same as the
      // opening-1000 → 1100 mature-account case.
      const diff =
        (Date.parse('2026-07-02T00:00:00Z') -
          Date.parse('2026-01-01T00:00:00Z')) /
        86_400_000;
      const expected = (Math.pow(1.1, 365 / diff) - 1) * 100;
      expect(parseFloat(m.ytdReturn.toString())).toBeCloseTo(expected, 2);
      jest.useRealTimers();
    });

    it('PROFIT/COST cashflows are NOT XIRR external flows (already in NAV growth)', async () => {
      // Deposit 1000 one year ago. PROFIT 100 mid-year (already on Balance →
      // NAV 1100). XIRR should treat this as "deposit 1000, NAV 1100 a year
      // later" = ~10%, NOT pull PROFIT into the XIRR series.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
        {
          type: 'PROFIT',
          currency: 'USD',
          amount: D(100),
          date: new Date('2025-07-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(parseFloat(m.xirr.toString())).toBeCloseTo(10, 4);
      jest.useRealTimers();
    });

    it('XIRR FX-converts non-base-currency DEPOSIT/WITHDRAWAL before solving', async () => {
      // Base USD. User deposited 10000 HKD one year ago (FX HKD→USD = 0.13 →
      // 1300 USD). Today NAV = 1500 USD. Expected XIRR ≈ (1500-1300)/1300 ≈ 15.38%.
      // If FX conversion were skipped, the calculator would see -10000 vs +1500
      // and return ≈ -85% — the test would fail loud.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'HKD',
          amount: D(10000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(parseFloat(m.xirr.toString())).toBeCloseTo(
        ((1500 - 1300) / 1300) * 100,
        2,
      );
      jest.useRealTimers();
    });

    it('XIRR uses each cashflow date independently (multi-deposit series)', async () => {
      // Three deposits on three distinct dates, plus current NAV. Verify the
      // returned rate satisfies NPV ≈ 0 against the canonical XIRR formula —
      // a regression that flattens all dates to a single value would still
      // pass the simpler one-deposit tests but break this one.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 3500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2024-01-01T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2024-07-01T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      const r = parseFloat(m.xirr.toString()) / 100;
      const dMin = new Date('2024-01-01T00:00:00.000Z').getTime();
      const t = (iso: string) =>
        (new Date(iso).getTime() - dMin) / 86400000 / 365;
      const npv =
        -1000 / Math.pow(1 + r, t('2024-01-01T00:00:00.000Z')) +
        -1000 / Math.pow(1 + r, t('2024-07-01T00:00:00.000Z')) +
        -1000 / Math.pow(1 + r, t('2025-01-01T00:00:00.000Z')) +
        3500 / Math.pow(1 + r, t('2026-01-01T00:00:00.000Z'));
      expect(Math.abs(npv)).toBeLessThan(1e-3);
      // Sanity: positive return (3500 ≥ 3000 invested).
      expect(r).toBeGreaterThan(0);
      jest.useRealTimers();
    });

    it('XIRR = -100% on total loss (NAV = 0, only deposits)', async () => {
      // Deposited 1000 a year ago, NAV is now 0 → XIRR is the asymptotic
      // -100%, not the misleading "0" the calculator's no-sign-change
      // fallback would otherwise produce.
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.nav.toString()).toBe('0');
      expect(m.xirr.toString()).toBe('-100');
      expect(m.projectedAnnualReturn.toString()).toBe('-100');
      jest.useRealTimers();
    });

    it('XIRR is 0 (not -100%) when NAV = 0 AND no deposits ever happened', async () => {
      // Fresh empty portfolio → no flows, no NAV → XIRR is undefined → 0.
      // Confirms the -100% special case requires actual deposits.
      mockPrisma.balance.findMany.mockResolvedValue([]);
      mockPrisma.cashflow.findMany.mockResolvedValue([]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.nav.toString()).toBe('0');
      expect(m.xirr.toString()).toBe('0');
      expect(m.projectedAnnualReturn.toString()).toBe('0');
    });

    it('throws NotFoundException when the portfolio row does not exist (stale cache / deleted)', async () => {
      // Cache could feed in an id whose row no longer exists. Surface 404,
      // not Prisma's P2025 → 500.
      mockPrisma.portfolio.findUnique.mockResolvedValue(null);
      await expect(
        service.getPortfolioMetrics('portfolio-stale'),
      ).rejects.toThrow(NotFoundException);
    });

    it('end-to-end fixture: open + closed + balances + PROFIT/COST + DEPOSIT (single integration check)', async () => {
      // Multi-currency sanity check exercising every limb of the metrics
      // computation in one fixture.
      //   Open:    AAPL × 10 @ avg 100 USD, price 120 → marketValue 1200 USD,
      //            unrealised 200, realisedPnl 50 → totalPnl 250.
      //   Closed:  realisedPnl sums: USD 30, HKD 100 (FX 0.13) → 30 + 13 = 43 USD.
      //   Cash balances: USD 500, HKD 200 → 500 + 26 = 526.
      //   PROFIT 10 USD − COST 4 USD → +6.
      //   marketExposure = 1200; NAV = 526 + 1200 = 1726.
      //   totalPnl = 250 + 43 + 6 = 299.
      //   XIRR series (pinned "now" = 2026-01-01):
      //     -600 on 2025-01-01 (deposit), +100 on 2025-07-01 (withdrawal),
      //     +1726 today. We don't hard-code the rate — we re-solve NPV at
      //     the returned rate and assert it ≈ 0 (the defining property).
      jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-aapl',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          realisedPnl: D(50),
        }),
      ]);
      mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 120 });
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });
      mockPrisma.balance.findMany.mockResolvedValue([
        makeBalance('USD', 500),
        makeBalance('HKD', 200),
      ]);
      mockPrisma.position.groupBy.mockResolvedValue([
        { currency: 'USD', _sum: { realisedPnl: D(30) } },
        { currency: 'HKD', _sum: { realisedPnl: D(100) } },
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'PROFIT',
          currency: 'USD',
          amount: D(10),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
        {
          type: 'COST',
          currency: 'USD',
          amount: D(4),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(600),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
        {
          type: 'WITHDRAWAL',
          currency: 'USD',
          amount: D(100),
          date: new Date('2025-07-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.cashBalance.toString()).toBe('526');
      expect(m.marketExposure.toString()).toBe('1200');
      expect(m.nav.toString()).toBe('1726');
      expect(m.totalPnl.toString()).toBe('299');
      // Independently re-solve XIRR NPV at the returned rate; assert ≈ 0.
      // Canonical form: PV at d_min = Σ Cf_i / (1+r)^((d_i − d_min)/365).
      const r = parseFloat(m.xirr.toString()) / 100;
      const dMin = new Date('2025-01-01T00:00:00.000Z').getTime();
      const t = (iso: string) =>
        (new Date(iso).getTime() - dMin) / 86400000 / 365;
      const npv =
        -600 / Math.pow(1 + r, t('2025-01-01T00:00:00.000Z')) +
        100 / Math.pow(1 + r, t('2025-07-01T00:00:00.000Z')) +
        1726 / Math.pow(1 + r, t('2026-01-01T00:00:00.000Z'));
      expect(Math.abs(npv)).toBeLessThan(1e-3);
      jest.useRealTimers();
    });
  });
});
