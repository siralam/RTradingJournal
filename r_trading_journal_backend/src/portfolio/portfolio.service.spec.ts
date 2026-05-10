import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PortfolioService } from './portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';

const D = (s: string | number) => new Prisma.Decimal(s);

const mockPrisma = {
  portfolio: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
  },
  position: {
    findMany: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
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
    coinGeckoId: null,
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
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.balance.findMany.mockResolvedValue([]);
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    mockPrisma.position.count.mockResolvedValue(0);
    mockPrisma.position.groupBy.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockMarketData.getBatchPrices.mockResolvedValue({});
    mockMarketData.getFXRates.mockResolvedValue({ rates: { USD: 1 } });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MarketDataService, useValue: mockMarketData },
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
    it('queries with the closed-list filter and chosen sort', async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.position.findMany.mockResolvedValue([]);

      await service.getClosedPositions(
        'portfolio-1',
        'realisedPnl',
        'desc',
        2,
        25,
      );

      const where = (
        mockPrisma.position.count.mock.calls as [
          { where: Record<string, unknown> },
        ][]
      )[0][0].where;
      expect(where).toMatchObject({
        portfolioId: 'portfolio-1',
        deletedAt: null,
        currentQuantity: 0,
        lastTransactionDate: { not: null },
      });

      const findManyArgs = (
        mockPrisma.position.findMany.mock.calls as [
          {
            where: Record<string, unknown>;
            orderBy: Record<string, string>;
            skip: number;
            take: number;
          },
        ][]
      )[0][0];
      expect(findManyArgs.orderBy).toEqual({ realisedPnl: 'desc' });
      expect(findManyArgs.skip).toBe(25); // (page=2 - 1) × pageSize=25
      expect(findManyArgs.take).toBe(25);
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
      expect(m.twrr.toString()).toBe('0');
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

    it('TWRR = (NAV − Σ(DEPOSIT − WITHDRAWAL)) / Σ(DEPOSIT − WITHDRAWAL) × 100', async () => {
      // DEPOSIT 1000, no positions → NAV = cashBalance = 1000 (deposit lands on Balance via the cashflow write hook in real usage; in this mock we wire the Balance directly).
      // Without market activity, TWRR = (1000 − 1000) / 1000 × 100 = 0.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1000)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        { type: 'DEPOSIT', currency: 'USD', amount: D(1000) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.twrr.toString()).toBe('0');
    });

    it('TWRR returns 0 when totalInvested is zero (avoids divide-by-zero)', async () => {
      // No DEPOSIT/WITHDRAWAL cashflows; balance comes from elsewhere.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.twrr.toString()).toBe('0');
    });

    it('TWRR positive when NAV > totalInvested', async () => {
      // Deposited 1000, NAV grew to 1500 (e.g. via realised gains landing on Balance) → TWRR = 50.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        { type: 'DEPOSIT', currency: 'USD', amount: D(1000) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.twrr.toString()).toBe('50');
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
      //   DEPOSIT 600 USD, WITHDRAWAL 100 USD → totalInvested 500.
      //   marketExposure = 1200; NAV = 526 + 1200 = 1726.
      //   totalPnl = 250 + 43 + 6 = 299.
      //   TWRR = (1726 − 500) / 500 × 100 = 245.2.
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
        { type: 'PROFIT', currency: 'USD', amount: D(10) },
        { type: 'COST', currency: 'USD', amount: D(4) },
        { type: 'DEPOSIT', currency: 'USD', amount: D(600) },
        { type: 'WITHDRAWAL', currency: 'USD', amount: D(100) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.cashBalance.toString()).toBe('526');
      expect(m.marketExposure.toString()).toBe('1200');
      expect(m.nav.toString()).toBe('1726');
      expect(m.totalPnl.toString()).toBe('299');
      expect(m.twrr.toString()).toBe('245.2');
    });
  });
});
