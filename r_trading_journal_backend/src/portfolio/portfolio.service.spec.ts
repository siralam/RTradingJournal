import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PortfolioService } from './portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';
import { NavHistoryService } from './nav-history.service';
import { BenchmarkPriceService } from './benchmark-price.service';
import { HistoricalPriceCache } from '../historical-data/historical-price-cache.service';
import { RedisService } from '../redis/redis.service';
import { createNearestPriorQueryRaw } from '../../test/support/nearest-prior-query.mock';
import { Decimal } from '../common/decimal';

const D = (s: string | number) => new Decimal(s);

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
  // NOT a plain stub: this double ROUTES by SQL and holds configured state
  // (cleared by `reset()` in `beforeEach`). Do not call `mockResolvedValue` or
  // `jest.resetAllMocks()` on it — either wipes the implementation, and every
  // history-touching test then fails for an unrelated reason.
  $queryRaw: createNearestPriorQueryRaw(),
  balance: {
    findMany: jest.fn(),
  },
  transaction: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
  },
  cashflow: {
    findMany: jest.fn(),
  },
  cryptoAsset: {
    findMany: jest.fn(),
  },
  stockAsset: {
    findMany: jest.fn(),
  },
  tag: {
    findMany: jest.fn(),
  },
  stockSplitHistory: {
    findMany: jest.fn(),
  },
  dividendHistory: {
    findMany: jest.fn(),
  },
};

const mockMarketData = {
  getBatchPriceDetails: jest.fn(),
  getLiveBenchmarkPricesByKey: jest.fn(),
  getFXRates: jest.fn(),
};

// Redis mock for the shared HistoricalPriceCache: always a miss on read so the
// benchmark resolution falls through to the (mocked) Postgres history query.
const mockRedis = {
  mget: jest.fn((keys: string[]) => Promise.resolve(keys.map(() => null))),
  set: jest.fn().mockResolvedValue(undefined),
};

/**
 * Wrap a `{ key: price }` map into the PriceDetail shape returned by
 * `getBatchPriceDetails`. These NAV-focused tests only care about price, so
 * change / changePercent default to null.
 */
function rawPrices(
  prices: Record<string, number>,
): Record<
  string,
  { price: number; change: number | null; changePercent: number | null }
> {
  const out: Record<
    string,
    { price: number; change: number | null; changePercent: number | null }
  > = {};
  for (const [key, price] of Object.entries(prices)) {
    out[key] = { price, change: null, changePercent: null };
  }
  return out;
}

/**
 * Mirror MarketDataService.getLiveBenchmarkPricesByKey: a `{ key: price }` map
 * (keyed by the resolved live key) becomes a `Map<key, Decimal>`.
 */
function liveBenchmarkMap(
  prices: Record<string, number>,
): Map<string, Decimal> {
  return new Map(Object.entries(prices).map(([k, v]) => [k, D(v)]));
}

const mockNavHistory = {
  getNavOnDate: jest.fn(),
  externalFlowsInBaseAtDateFx: jest.fn(),
  earliestEventDay: jest.fn(),
  getNavHistory: jest.fn(),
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
    benchmark: null as string | null,
    targetNavPercent: null as Decimal | null,
    cryptoAssetId: null,
    exchangeId: 'ex-us',
    canonicalSymbol: 'AAPL',
    customName: null as string | null,
    manualPrice: null as Decimal | null,
    manualPriceUpdatedAt: null as Date | null,
    currentQuantity: D(10),
    averageEntryPrice: D(150),
    realisedPnl: D(0),
    // Lifetime opening-leg aggregates (nullable columns). Default to a simple
    // un-scaled lot so lifetimeCostBasis = averageEntryPrice × currentQuantity.
    lifetimeAvgEntryPrice: D(150) as Decimal | null,
    openedQuantity: D(10) as Decimal | null,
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
    // `reset()` clears EVERY piece of the double's state, so adding a new
    // knob can't leave a stale one bleeding into the next test. No fallback is
    // configured here on purpose: the only non-history raw query this service
    // issues is the `realisedPnl` FxRate join, and the three tests that
    // exercise it set their own. Any OTHER raw query then fails loudly instead
    // of coming back as a silent empty result.
    mockPrisma.$queryRaw.reset();
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.tag.findMany.mockResolvedValue([]);
    mockPrisma.balance.findMany.mockResolvedValue([]);
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    // Default: no transactions → first-run (hasTransactions=false). Metrics
    // tests that need a populated portfolio override this per-case.
    mockPrisma.transaction.findFirst.mockResolvedValue(null);
    mockPrisma.position.count.mockResolvedValue(0);
    mockPrisma.position.groupBy.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
    mockPrisma.stockAsset.findMany.mockResolvedValue([]);
    mockPrisma.stockSplitHistory.findMany.mockResolvedValue([]);
    mockPrisma.dividendHistory.findMany.mockResolvedValue([]);
    mockRedis.mget.mockImplementation((keys: string[]) =>
      Promise.resolve(keys.map(() => null)),
    );
    mockMarketData.getBatchPriceDetails.mockResolvedValue(rawPrices({}));
    mockMarketData.getLiveBenchmarkPricesByKey.mockResolvedValue(new Map());
    mockMarketData.getFXRates.mockResolvedValue({ rates: { USD: 1 } });
    // Default: prior-year-end NAV is a §6.3 gap → ytdReturn / ytdPnl fall
    // back to "0", never perturbing unrelated metrics assertions.
    mockNavHistory.getNavOnDate.mockResolvedValue(null);
    // Default: value YTD flows 1:1 (single-currency USD tests). DEPOSIT +,
    // WITHDRAWAL −. Tests needing a historical-FX gap override with `null`.
    mockNavHistory.externalFlowsInBaseAtDateFx.mockImplementation(
      (
        _portfolioId: string,
        flows: {
          amount: ReturnType<typeof D>;
          date: Date;
          type: 'DEPOSIT' | 'WITHDRAWAL';
        }[],
      ) => {
        let total = D(0);
        const items = flows.map((f) => {
          const signedBase =
            f.type === 'DEPOSIT' ? f.amount : f.amount.negated();
          total = total.plus(signedBase);
          return { signedBase, date: f.date };
        });
        return Promise.resolve({ items, total });
      },
    );
    // Default: no events → the TWRR path short-circuits to {null, null} without
    // a sweep, so existing money-weighted assertions are undisturbed. TWRR
    // tests override `earliestEventDay` + `getNavHistory` with a daily series.
    mockNavHistory.earliestEventDay.mockResolvedValue(null);
    mockNavHistory.getNavHistory.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortfolioService,
        BenchmarkPriceService,
        HistoricalPriceCache,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MarketDataService, useValue: mockMarketData },
        { provide: NavHistoryService, useValue: mockNavHistory },
        { provide: RedisService, useValue: mockRedis },
      ],
    }).compile();

    service = module.get<PortfolioService>(PortfolioService);
  });

  // ─── convertAmount (latest-rate FX conversion, null on gap) ─────────────────

  describe('convertAmount', () => {
    it('multiplies by rates[from] from getFXRates(to) — the to-per-from factor', async () => {
      // getFXRates(base) returns "value of 1 currency in base"; base = to, so
      // rates[from] is how many `to` per 1 `from`. 100 USD × 7.8 = 780 HKD.
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { HKD: 1, USD: 7.8 },
      });

      const out = await service.convertAmount(D(100), 'USD', 'HKD');

      expect(mockMarketData.getFXRates).toHaveBeenCalledWith('HKD');
      expect(out?.toString()).toBe('780');
    });

    it('is a no-op (rate 1) when from === to, without fetching rates', async () => {
      const out = await service.convertAmount(D(250), 'USD', 'USD');
      expect(out?.toString()).toBe('250');
      expect(mockMarketData.getFXRates).not.toHaveBeenCalled();
    });

    it('returns null (not a fabricated number) when the rate is missing', async () => {
      mockMarketData.getFXRates.mockResolvedValue({ rates: { HKD: 1 } }); // no USD
      const out = await service.convertAmount(D(100), 'USD', 'HKD');
      expect(out).toBeNull();
    });

    it('treats the provider 0-rate sentinel as unavailable → null (never × 0)', async () => {
      // getFXRates stores 0 for a rate it could not resolve; a real rate is
      // never 0, so this must defer, not mint a 0-value conversion.
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { HKD: 1, USD: 0 },
      });
      const out = await service.convertAmount(D(100), 'USD', 'HKD');
      expect(out).toBeNull();
    });

    it('returns null when the rate provider throws', async () => {
      mockMarketData.getFXRates.mockRejectedValue(new Error('provider down'));
      const out = await service.convertAmount(D(100), 'USD', 'HKD');
      expect(out).toBeNull();
    });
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
      expect(mockMarketData.getBatchPriceDetails).not.toHaveBeenCalled();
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      expect(result).toHaveLength(1);
      const aapl = result[0];
      expect(aapl.id).toBe('pos-1');
      expect(aapl.marketValue?.toString()).toBe('1200');
      expect(aapl.marketValueInBase?.toString()).toBe('1200');
      // unrealised = 1200 - (10 × 100) = 200; total = 200 + 0 realised
      expect(aapl.unrealisedPnl?.toString()).toBe('200');
      expect(aapl.totalPnl?.toString()).toBe('200');
      // 1200 / 2000 × 100 = 60
      expect(aapl.percentOfNav?.toString()).toBe('60');
      expect(aapl.isOpen).toBe(true);
    });

    it('keeps initialEntry from the first BUY/SELL, not from an income row', async () => {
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
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          id: 't2',
          positionId: 'pos-1',
          type: 'DIVIDEND',
          ticker: 'AAPL',
          assetType: 'STOCK',
          // Dated (and returned) BEFORE the BUY: if the BUY/SELL check were
          // dropped, this price-less row would become the "first trade".
          date: new Date('2025-12-10T00:00:00.000Z'),
          quantity: null,
          price: null,
          fees: D(0),
          amount: D('12.5'),
          tags: [],
          remarks: null,
          deletedAt: null,
          createdAt: new Date('2025-12-10T00:00:00.000Z'),
          portfolioId: 'portfolio-1',
        },
        {
          id: 't1',
          positionId: 'pos-1',
          type: 'BUY',
          ticker: 'AAPL',
          assetType: 'STOCK',
          date: new Date('2026-01-02T00:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
          tags: [],
          remarks: null,
          deletedAt: null,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
          portfolioId: 'portfolio-1',
        },
        {
          id: 't3',
          positionId: 'pos-1',
          type: 'OTHERS',
          ticker: 'AAPL',
          assetType: 'STOCK',
          date: new Date('2026-03-01T00:00:00.000Z'),
          quantity: null,
          price: null,
          fees: D(0),
          amount: D('2.5'),
          tags: [],
          remarks: null,
          deletedAt: null,
          createdAt: new Date('2026-03-01T00:00:00.000Z'),
          portfolioId: 'portfolio-1',
        },
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const [aapl] = await service.getOpenPositions('portfolio-1');
      // initialEntry still resolves from the first BUY (not the DIVIDEND row).
      expect(aapl.initialEntry?.toString()).toBe('100');
    });

    // ─── CUSTOM positions (ADR-51: manual price, no provider) ───────────────

    function makeCustomPositionRow(overrides: Record<string, unknown> = {}) {
      return makePositionRow({
        id: 'custom-1',
        ticker: 'MYASSET',
        assetType: 'CUSTOM',
        exchange: '',
        exchangeId: null,
        canonicalSymbol: null,
        customName: 'My asset',
        ...overrides,
      });
    }

    function makeTrade(
      id: string,
      positionId: string,
      type: 'BUY' | 'SELL',
      date: string,
      price: string,
      quantity = '10',
    ) {
      return {
        id,
        positionId,
        type,
        ticker: 'MYASSET',
        assetType: 'CUSTOM',
        date: new Date(date),
        quantity: D(quantity),
        price: D(price),
        fees: D(0),
        amount: D(0),
        tags: [],
        remarks: null,
        deletedAt: null,
        createdAt: new Date(date),
        portfolioId: 'portfolio-1',
      };
    }

    describe('CUSTOM positions', () => {
      it('prices from manualPrice, keeps change/changePercent null, and never hits market-data', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            currentQuantity: D(10),
            averageEntryPrice: D(100),
            manualPrice: D(120),
            manualPriceUpdatedAt: new Date('2026-07-01T00:00:00.000Z'),
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        expect(custom.currentPrice?.toString()).toBe('120');
        expect(custom.marketValue?.toString()).toBe('1200');
        // No daily-close concept for a manually-priced asset — always null.
        expect(custom.priceChange).toBeNull();
        expect(custom.priceChangePercent).toBeNull();
        expect(custom.manualPrice?.toString()).toBe('120');
        expect(custom.manualPriceUpdatedAt).toBe('2026-07-01T00:00:00.000Z');
        // CUSTOM-only portfolio → the market-data layer is never consulted.
        expect(mockMarketData.getBatchPriceDetails).not.toHaveBeenCalled();
      });

      it('a trade dated on a LATER UTC day than the manual anchor wins (newer observation)', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            currentQuantity: D(10),
            averageEntryPrice: D(100),
            manualPrice: D(90),
            manualPriceUpdatedAt: new Date('2026-03-01T10:00:00.000Z'),
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);
        mockPrisma.transaction.findMany.mockResolvedValue([
          makeTrade('t1', 'custom-1', 'BUY', '2026-04-15T00:00:00.000Z', '95'),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        // The 04-15 trade is a newer observation than the 03-01 manual price
        // — same rule as the historical series' flat-carry terminal.
        expect(custom.currentPrice?.toString()).toBe('95');
      });

      it('the manual price wins a SAME-day tie with a trade', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            currentQuantity: D(10),
            averageEntryPrice: D(100),
            manualPrice: D(90),
            manualPriceUpdatedAt: new Date('2026-03-01T18:00:00.000Z'),
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);
        mockPrisma.transaction.findMany.mockResolvedValue([
          makeTrade('t1', 'custom-1', 'BUY', '2026-03-01T09:00:00.000Z', '95'),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        expect(custom.currentPrice?.toString()).toBe('90');
      });

      it('falls back to the LAST BUY/SELL trade price when no manual price is set', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            currentQuantity: D(10),
            averageEntryPrice: D(100),
            manualPrice: null,
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);
        mockPrisma.transaction.findMany.mockResolvedValue([
          makeTrade('t1', 'custom-1', 'BUY', '2026-01-02T00:00:00.000Z', '100'),
          makeTrade('t2', 'custom-1', 'BUY', '2026-03-02T00:00:00.000Z', '110'),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        // The most recent observation (the 110 BUY), not the first.
        expect(custom.currentPrice?.toString()).toBe('110');
        expect(custom.marketValue?.toString()).toBe('1100');
        expect(custom.manualPrice).toBeNull();
      });

      it('leaves currentPrice null (gap, never 0) when there is no manual price and no trade', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            currentQuantity: D(0),
            averageEntryPrice: D(0),
            manualPrice: null,
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        expect(custom.currentPrice).toBeNull();
        // No observation at all → mark-to-market unknowable, null not 0.
        expect(custom.marketValue).toBeNull();
      });

      it('excludes CUSTOM from the market-data batch but still prices STOCK siblings', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makePositionRow({
            id: 'pos-1',
            ticker: 'AAPL',
            currentQuantity: D(10),
            averageEntryPrice: D(100),
          }),
          makeCustomPositionRow({
            currentQuantity: D(2),
            averageEntryPrice: D(50),
            manualPrice: D(60),
            manualPriceUpdatedAt: new Date('2026-06-01T00:00:00.000Z'),
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);
        mockMarketData.getBatchPriceDetails.mockResolvedValue(
          rawPrices({ AAPL: 120 }),
        );

        const result = await service.getOpenPositions('portfolio-1');
        const entries = (
          mockMarketData.getBatchPriceDetails.mock.calls as [
            { ticker: string }[],
          ][]
        )[0][0];
        expect(entries.map((e) => e.ticker)).toEqual(['AAPL']);
        expect(
          result.find((p) => p.id === 'custom-1')?.currentPrice?.toString(),
        ).toBe('60');
        expect(
          result.find((p) => p.id === 'pos-1')?.currentPrice?.toString(),
        ).toBe('120');
      });

      it('resolves assetName from the row customName, never from the StockAsset master', async () => {
        mockPrisma.position.findMany.mockResolvedValue([
          makeCustomPositionRow({
            // Free-text ticker colliding with a real stock symbol on purpose.
            ticker: 'AAPL',
            currentQuantity: D(1),
            manualPrice: D(10),
            manualPriceUpdatedAt: new Date('2026-06-01T00:00:00.000Z'),
          }),
        ]);
        mockPrisma.balance.findMany.mockResolvedValue([
          makeBalance('USD', 800),
        ]);

        const [custom] = await service.getOpenPositions('portfolio-1');
        expect(custom.assetName).toBe('My asset');
        // The master lookup is never consulted for a CUSTOM ticker — a
        // collision with a real symbol must not pick up a foreign name.
        expect(mockPrisma.stockAsset.findMany).not.toHaveBeenCalled();
      });
    });

    it('queries only live BUY/SELL trades (soft-delete filter + type filter)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          ticker: 'AAPL',
          currentQuantity: D(10),
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      await service.getOpenPositions('portfolio-1');
      // The initialEntry / last-trade query must exclude soft-deleted rows and
      // must not load income rows (they are already inside realisedPnl).
      const tradesArg = (
        mockPrisma.transaction.findMany.mock.calls as [
          { where: Record<string, unknown> },
        ][]
      )[0][0];
      expect(tradesArg.where).toMatchObject({
        deletedAt: null,
        type: { in: ['BUY', 'SELL'] },
      });
    });

    it('exposes lifetimeCostBasis = lifetimeAvgEntryPrice × |openedQuantity| for the lifetime-return denominator', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          lifetimeAvgEntryPrice: D(100),
          openedQuantity: D(100), // sold down from 100 → 10
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const [aapl] = await service.getOpenPositions('portfolio-1');
      // 100 × |100| = 10000 (lifetime invested), NOT the current-lot 100 × 10.
      expect(aapl.lifetimeCostBasis?.toString()).toBe('10000');
    });

    it('leaves lifetimeCostBasis null when the opening-leg aggregates are not yet backfilled', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          lifetimeAvgEntryPrice: null,
          openedQuantity: null,
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const [aapl] = await service.getOpenPositions('portfolio-1');
      // Never fabricate a denominator (ADR-06) → null, client omits income term.
      expect(aapl.lifetimeCostBasis).toBeNull();
    });

    it('carries the live absolute + fraction change from the price detail', async () => {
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
      // Provider gives a 0.95% move (+1.5 absolute). changePercent crosses as a
      // fraction (0.95 ÷ 100 = 0.0095); change passes through unchanged.
      mockMarketData.getBatchPriceDetails.mockResolvedValue({
        AAPL: { price: 120, change: 1.5, changePercent: 0.95 },
      });

      const [aapl] = await service.getOpenPositions('portfolio-1');
      expect(aapl.priceChange?.toString()).toBe('1.5');
      expect(aapl.priceChangePercent?.toString()).toBe('0.0095');
    });

    it('leaves change figures null when the price detail omits them (never 0)', async () => {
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const [aapl] = await service.getOpenPositions('portfolio-1');
      expect(aapl.priceChange).toBeNull();
      expect(aapl.priceChangePercent).toBeNull();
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
          canonicalSymbol: '2828.HK',
          currency: 'HKD',
          currentQuantity: D(100),
          averageEntryPrice: D(50),
        }),
      ]);
      // Keyed by the LISTING, not the typed ticker (ADR-76 amendment).
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ '2828.HK': 60 }),
      );
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, HKD: 0.13 },
      });

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.marketValue?.toString()).toBe('6000');
      expect(pos.marketValueInBase?.toString()).toBe('780');
    });

    it('missing current price (Redis miss) → structural nulls, never a fabricated 0', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      // No price returned for AAPL.
      mockMarketData.getBatchPriceDetails.mockResolvedValue(rawPrices({}));

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.currentPrice).toBeNull();
      expect(pos.marketValue).toBeNull();
      expect(pos.marketValueInBase).toBeNull();
      expect(pos.unrealisedPnl).toBeNull();
      expect(pos.totalPnl).toBeNull();
      expect(pos.percentOfNav).toBeNull();
    });

    it('prices two listings typed with the SAME ticker independently (live key = listing, ADR-76 amendment)', async () => {
      // Both typed `SHOP`; one picked the TSX listing, one the US listing. The
      // live cache is keyed per listing, so each must read its OWN price —
      // never the other listing's price in the wrong currency.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-tsx',
          ticker: 'SHOP',
          canonicalSymbol: 'SHOP.TO',
          currency: 'CAD',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
        makePositionRow({
          id: 'pos-us',
          ticker: 'SHOP',
          canonicalSymbol: 'SHOP',
          currency: 'USD',
          currentQuantity: D(10),
          averageEntryPrice: D(70),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ 'SHOP.TO': 150, SHOP: 110 }),
      );
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, CAD: 0.73 },
      });

      const result = await service.getOpenPositions('portfolio-1');
      const tsx = result.find((p) => p.id === 'pos-tsx');
      const us = result.find((p) => p.id === 'pos-us');
      expect(tsx?.currentPrice?.toString()).toBe('150');
      expect(us?.currentPrice?.toString()).toBe('110');

      // The batch request carries each listing, so the reader can key on it.
      const [entries] = mockMarketData.getBatchPriceDetails.mock.calls[0] as [
        Array<{ ticker: string; canonicalSymbol?: string | null }>,
      ];
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ticker: 'SHOP',
            canonicalSymbol: 'SHOP.TO',
          }),
          expect.objectContaining({ ticker: 'SHOP', canonicalSymbol: 'SHOP' }),
        ]),
      );
    });

    it('missing price on ONE position nulls the NAV-derived fields on EVERY row (partial NAV is never served)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-priced',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          currentStopLoss: D(90),
          initialStopLoss: D(90),
        }),
        makePositionRow({
          id: 'pos-unpriced',
          ticker: 'GONE',
          canonicalSymbol: 'GONE',
          currentQuantity: D(5),
          averageEntryPrice: D(40),
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      // Only AAPL resolves.
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      const priced = result.find((p) => p.id === 'pos-priced');
      const unpriced = result.find((p) => p.id === 'pos-unpriced');
      // The priced row keeps its own-currency mark-to-market fields…
      expect(priced?.currentPrice?.toString()).toBe('120');
      expect(priced?.marketValue?.toString()).toBe('1200');
      expect(priced?.marketValueInBase?.toString()).toBe('1200');
      expect(priced?.unrealisedPnl?.toString()).toBe('200');
      // …but every NAV-derived field is null: the NAV denominator (and the R
      // value derived from it) is unknowable while GONE has no price.
      expect(priced?.percentOfNav).toBeNull();
      expect(priced?.riskInR).toBeNull();
      expect(priced?.positionSizeInR).toBeNull();
      expect(unpriced?.marketValue).toBeNull();
      expect(unpriced?.percentOfNav).toBeNull();
    });

    it('passes the poll window + omit mode to getBatchPriceDetails (self-heal gets a chance, list never 503s)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      await service.getOpenPositions('portfolio-1');
      expect(mockMarketData.getBatchPriceDetails).toHaveBeenCalledWith(
        expect.any(Array),
        3000,
        'omit',
      );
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 150 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      expect(result.map((p) => p.id).sort()).toEqual([
        'pos-aapl-long',
        'pos-aapl-swing',
      ]);
    });

    it('sorts by lastTransactionDate desc with nulls last (server-side default)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-mid',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-02-10T00:00:00.000Z'),
        }),
        makePositionRow({
          id: 'pos-null',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: null,
        }),
        makePositionRow({
          id: 'pos-newest',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-03-01T00:00:00.000Z'),
        }),
        makePositionRow({
          id: 'pos-oldest',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-01-01T00:00:00.000Z'),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      expect(result.map((p) => p.id)).toEqual([
        'pos-newest',
        'pos-mid',
        'pos-oldest',
        'pos-null',
      ]);
    });

    it('breaks ties deterministically on id (ascending) when lastTransactionDate matches', async () => {
      const sameDate = new Date('2026-02-10T00:00:00.000Z');
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-b',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: sameDate,
        }),
        makePositionRow({
          id: 'pos-a',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: sameDate,
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      expect(result.map((p) => p.id)).toEqual(['pos-a', 'pos-b']);
    });

    it('falls through to id tiebreak when both lastTransactionDate values are null', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-b',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: null,
        }),
        makePositionRow({
          id: 'pos-a',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: null,
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      expect(result.map((p) => p.id)).toEqual(['pos-a', 'pos-b']);
    });

    it('attaches benchmark prices; open window-end falls back to the nearest-prior historical close when no live benchmark price is cached', async () => {
      // The live benchmark price is preferred for the open window-end, but the
      // default market-data mock returns no SPY price → live miss → historical
      // fallback. Pin "now" so the assertion against the 2026-02-15 close is
      // deterministic regardless of system clock.
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));

      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          benchmark: 'SPY',
          entryDate: new Date('2026-01-05T00:00:00.000Z'),
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-02-01T00:00:00.000Z'),
        }),
        makePositionRow({
          id: 'pos-2',
          benchmark: null,
          entryDate: new Date('2026-01-05T00:00:00.000Z'),
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-02-02T00:00:00.000Z'),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );
      mockPrisma.$queryRaw.setStockRows([
        {
          ticker: 'SPY',
          date: new Date('2026-01-05T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-15T00:00:00.000Z'),
          close: D('480'),
        },
      ]);

      try {
        const result = await service.getOpenPositions('portfolio-1');
        const benched = result.find((p) => p.id === 'pos-1');
        const unbenched = result.find((p) => p.id === 'pos-2');

        expect(benched?.benchmarkPriceAtEntry?.toString()).toBe('470');
        // Window end = pinned "now" = 2026-03-01; nearest-prior close in the
        // fixture is 2026-02-15.
        expect(benched?.benchmarkPriceAtWindowEnd?.toString()).toBe('480');
        expect(unbenched?.benchmarkPriceAtEntry).toBeNull();
        expect(unbenched?.benchmarkPriceAtWindowEnd).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('prefers the live benchmark price for the open window-end (matched live window)', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));

      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          benchmark: 'SPY',
          entryDate: new Date('2026-01-05T00:00:00.000Z'),
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-02-01T00:00:00.000Z'),
        }),
      ]);
      // SPY has a live price now → it wins over the stale 2026-02-15 close.
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );
      mockMarketData.getLiveBenchmarkPricesByKey.mockResolvedValue(
        liveBenchmarkMap({ SPY: 505 }),
      );
      mockPrisma.$queryRaw.setStockRows([
        {
          ticker: 'SPY',
          date: new Date('2026-01-05T00:00:00.000Z'),
          close: D('470'),
        },
        {
          ticker: 'SPY',
          date: new Date('2026-02-15T00:00:00.000Z'),
          close: D('480'),
        },
      ]);

      try {
        const result = await service.getOpenPositions('portfolio-1');
        const benched = result.find((p) => p.id === 'pos-1');
        expect(benched?.benchmarkPriceAtEntry?.toString()).toBe('470');
        expect(benched?.benchmarkPriceAtWindowEnd?.toString()).toBe('505');
      } finally {
        jest.useRealTimers();
      }
    });

    it('split-adjusts the open benchmark entry close onto the window-end basis', async () => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-03-01T12:00:00.000Z'));

      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          benchmark: 'SPY',
          entryDate: new Date('2026-01-05T00:00:00.000Z'),
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-02-01T00:00:00.000Z'),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );
      mockMarketData.getLiveBenchmarkPricesByKey.mockResolvedValue(
        liveBenchmarkMap({ SPY: 120 }),
      );
      mockPrisma.$queryRaw.setStockRows([
        {
          ticker: 'SPY',
          date: new Date('2026-01-05T00:00:00.000Z'),
          close: D('480'),
        },
      ]);
      // 4-for-1 forward split after entry → raw 480 entry close ÷ 4 = 120,
      // comparable to the post-split live price of 120 (0% return).
      mockPrisma.stockSplitHistory.findMany.mockResolvedValue([
        {
          ticker: 'SPY',
          exDate: new Date('2026-02-10T00:00:00.000Z'),
          ratio: D('4'),
        },
      ]);

      try {
        const result = await service.getOpenPositions('portfolio-1');
        const benched = result.find((p) => p.id === 'pos-1');
        expect(benched?.benchmarkPriceAtEntry?.toString()).toBe('120');
        expect(benched?.benchmarkPriceAtWindowEnd?.toString()).toBe('120');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not mutate the underlying loader array (guards against shared-state corruption)', async () => {
      const rows = [
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-01-01T00:00:00.000Z'),
        }),
        makePositionRow({
          id: 'pos-2',
          currentQuantity: D(1),
          averageEntryPrice: D(100),
          lastTransactionDate: new Date('2026-03-01T00:00:00.000Z'),
        }),
      ];
      const originalIdOrder = rows.map((r) => r.id);
      mockPrisma.position.findMany.mockResolvedValue(rows);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 100 }),
      );

      await service.getOpenPositions('portfolio-1');

      // Loader rows must remain in their original order — getOpenPositions
      // sorts a *copy* so other callers reading state.openPositions
      // (e.g. getPortfolioMetrics) see the unsorted snapshot.
      expect(rows.map((r) => r.id)).toEqual(originalIdOrder);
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({
          'crypto-bitcoin': 95000,
          'crypto-btc-token': 0.01,
        }),
      );

      const result = await service.getOpenPositions('portfolio-1');
      const native = result.find((p) => p.id === 'pos-native-btc');
      const token = result.find((p) => p.id === 'pos-token-btc');

      expect(native?.currentPrice?.toString()).toBe('95000');
      expect(native?.marketValue?.toString()).toBe('95000');
      expect(token?.currentPrice?.toString()).toBe('0.01');
      expect(token?.marketValue?.toString()).toBe('10');
      expect(mockMarketData.getBatchPriceDetails).toHaveBeenCalledWith(
        [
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
        ],
        3000,
        'omit',
      );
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

    it('treats a rate of 0 as MISSING, never as a rate (no fabricated-zero NAV)', async () => {
      // `getFXRates` encodes a provider-omitted currency in-band as 0. Accepted
      // as a rate, JPY holdings would be valued at exactly 0 and folded
      // silently into NAV — the convention-14 / ADR-06 failure. Fail loud.
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, JPY: 0 },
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 110 }),
      );
      // Even if the FX provider is down…
      mockMarketData.getFXRates.mockRejectedValue(new Error('FX down'));

      // …the request still succeeds because no FX is needed.
      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.marketValueInBase?.toString()).toBe('1100');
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 90 }),
      );

      const [pos] = await service.getOpenPositions('portfolio-1');
      expect(pos.quantity.toString()).toBe('-10');
      expect(pos.marketValue?.toString()).toBe('-900');
      expect(pos.unrealisedPnl?.toString()).toBe('100');
      expect(pos.totalPnl?.toString()).toBe('100');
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 105 }),
      );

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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 110 }),
      );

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
    const closedWhere = () =>
      (
        mockPrisma.position.findMany.mock.calls as [
          { where: Prisma.PositionWhereInput },
        ][]
      )[0][0].where;

    // The SQL fragments a raw query was built from, with their bound values.
    const rawFragments = () =>
      (mockPrisma.$queryRaw.mock.calls[0] as unknown[])
        .slice(1)
        .filter((v): v is Prisma.Sql => v instanceof Object && 'strings' in v)
        .map((v) => ({ text: v.strings.join('?'), values: v.values }));

    it('tag filter keeps only positions carrying EVERY chosen tag (Prisma path)', async () => {
      mockPrisma.position.count.mockResolvedValue(0);

      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        undefined,
        undefined,
        undefined,
        undefined,
        ['t1', 't2'],
      );

      expect(closedWhere().tags).toEqual({ hasEvery: ['t1', 't2'] });
      // count and page use the same WHERE, so the page count stays right.
      const countWhere = (
        mockPrisma.position.count.mock.calls as [
          { where: Prisma.PositionWhereInput },
        ][]
      )[0][0].where;
      expect(countWhere.tags).toEqual({ hasEvery: ['t1', 't2'] });
    });

    it('no tag filter → no tags clause, and no tag lookup without a search', async () => {
      mockPrisma.position.count.mockResolvedValue(0);

      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        undefined,
        undefined,
        undefined,
        undefined,
        [],
      );

      expect(closedWhere().tags).toBeUndefined();
      expect(mockPrisma.tag.findMany).not.toHaveBeenCalled();
    });

    it("search matches the portfolio owner's tag NAMES (→ tags hasSome in the OR)", async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.stockAsset.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
      mockPrisma.tag.findMany.mockResolvedValue([{ id: 't-swing' }]);

      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        'swing',
      );

      expect(mockPrisma.tag.findMany).toHaveBeenCalledWith({
        where: {
          deletedAt: null,
          name: { contains: 'swing', mode: 'insensitive' },
          user: { portfolios: { some: { id: 'portfolio-1' } } },
        },
        select: { id: true },
      });
      expect(closedWhere().OR).toEqual(
        expect.arrayContaining([{ tags: { hasSome: ['t-swing'] } }]),
      );
    });

    it('realisedPnl (raw) path applies the tag filter and the tag-name search', async () => {
      mockPrisma.$queryRaw.setFallback([]);
      mockPrisma.stockAsset.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);
      mockPrisma.tag.findMany.mockResolvedValue([{ id: 't-swing' }]);

      await service.getClosedPositions(
        'portfolio-1',
        'realisedPnl',
        'desc',
        1,
        25,
        'swing',
        undefined,
        undefined,
        undefined,
        ['t1', 't2'],
      );

      const fragments = rawFragments();
      const tagFilter = fragments.find((f) => f.text.includes('@>'));
      expect(tagFilter?.text).toContain('p.tags @>');
      expect(tagFilter?.values).toEqual([['t1', 't2']]);
      const search = fragments.find((f) => f.text.includes('ILIKE'));
      expect(search?.text).toContain('p.tags &&');
      expect(search?.values).toContainEqual(['t-swing']);
    });

    it('sorts realisedPnl via the FxRate raw-query path in base currency', async () => {
      // realisedPnl bypasses the Prisma orderBy path: it resolves the
      // portfolio's base currency, runs a $queryRaw JOIN against FxRate to
      // order by base-currency P&L, then re-fetches typed rows by id.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue(
        makePortfolio({ currency: 'usd' }),
      );
      mockPrisma.$queryRaw.setFallback([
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

    it('resolves assetName per row from the asset masters (stock→StockAsset, crypto→CryptoAsset; null when absent)', async () => {
      mockPrisma.position.count.mockResolvedValue(3);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-stock',
          currentQuantity: D(0),
          assetType: 'STOCK',
          canonicalSymbol: 'AAPL',
          ticker: 'AAPL',
          cryptoAssetId: null,
        }),
        makePositionRow({
          id: 'pos-crypto',
          currentQuantity: D(0),
          assetType: 'CRYPTO',
          canonicalSymbol: null,
          ticker: 'BTC',
          cryptoAssetId: 'cry-btc',
        }),
        makePositionRow({
          id: 'pos-unknown',
          currentQuantity: D(0),
          assetType: 'STOCK',
          canonicalSymbol: 'NEW',
          ticker: 'NEW',
          cryptoAssetId: null,
        }),
      ]);
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL', name: 'Apple Inc' },
        // 'NEW' deliberately absent → null (row not created / name not fetched).
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'cry-btc', name: 'Bitcoin' },
      ]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
      );

      expect(result.assetNames.get('pos-stock')).toBe('Apple Inc');
      expect(result.assetNames.get('pos-crypto')).toBe('Bitcoin');
      // present in the lookup but no row / name yet → null, never a placeholder.
      expect(result.assetNames.get('pos-unknown')).toBeNull();

      // Stock keyed by canonicalSymbol, crypto by cryptoAssetId — no crossover.
      const stockWhere = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          { where: { canonicalSymbol: { in: string[] } } },
        ][]
      )[0][0].where;
      expect([...stockWhere.canonicalSymbol.in].sort()).toEqual([
        'AAPL',
        'NEW',
      ]);
      const cryptoWhere = (
        mockPrisma.cryptoAsset.findMany.mock.calls as [
          { where: { id: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(cryptoWhere.id.in).toEqual(['cry-btc']);
    });

    it('falls back to ticker as the stock key when canonicalSymbol is null', async () => {
      mockPrisma.position.count.mockResolvedValue(1);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-tw',
          currentQuantity: D(0),
          assetType: 'STOCK',
          canonicalSymbol: null,
          ticker: '2330',
          cryptoAssetId: null,
        }),
      ]);
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: '2330', name: 'TSMC' },
      ]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
      );

      const stockWhere = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          { where: { canonicalSymbol: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(stockWhere.canonicalSymbol.in).toEqual(['2330']);
      expect(result.assetNames.get('pos-tw')).toBe('TSMC');
    });

    it('search also matches positions by asset NAME (resolved from the masters → folded into the WHERE)', async () => {
      mockPrisma.position.count.mockResolvedValue(1);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({ id: 'p-aapl', currentQuantity: D(0) }),
      ]);
      // "Apple" matches the AAPL StockAsset by name; no crypto name match.
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL', name: 'Apple Inc' },
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);

      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        'Apple',
      );

      // the name lookup queried the master by case-insensitive contains
      const nameLookupWhere = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          { where: { name?: { contains: string; mode: string } } },
        ][]
      )[0][0].where;
      expect(nameLookupWhere.name).toEqual({
        contains: 'Apple',
        mode: 'insensitive',
      });

      // and the matched symbol was folded into the position WHERE's OR, with the
      // precise null-canonicalSymbol→ticker fallback clause.
      const where = (
        mockPrisma.position.findMany.mock.calls as [
          { where: { OR?: unknown[] } },
        ][]
      )[0][0].where;
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { canonicalSymbol: { in: ['AAPL'] } },
          // null→ticker fallback is STOCK-gated (no crypto false-positive).
          {
            canonicalSymbol: null,
            ticker: { in: ['AAPL'] },
            assetType: 'STOCK',
          },
        ]),
      );

      // Seed optimisation: the page row "AAPL" matched by name, so its display
      // name comes from the search lookup's result — resolveAssetNames issues NO
      // second StockAsset query (findMany called once: the name lookup only).
      expect(mockPrisma.stockAsset.findMany).toHaveBeenCalledTimes(1);
    });

    it('search matches by crypto name → folds cryptoAssetId IN into the WHERE', async () => {
      mockPrisma.position.count.mockResolvedValue(1);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'p-btc',
          currentQuantity: D(0),
          assetType: 'CRYPTO',
          canonicalSymbol: null,
          ticker: 'BTC',
          cryptoAssetId: 'cry-btc',
        }),
      ]);
      mockPrisma.stockAsset.findMany.mockResolvedValue([]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([
        { id: 'cry-btc', name: 'Bitcoin' },
      ]);

      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        'Bitcoin',
      );

      const where = (
        mockPrisma.position.findMany.mock.calls as [
          { where: { OR?: unknown[] } },
        ][]
      )[0][0].where;
      expect(where.OR).toEqual(
        expect.arrayContaining([{ cryptoAssetId: { in: ['cry-btc'] } }]),
      );

      // Seed optimisation: the page's crypto row came back in the name lookup,
      // so resolveAssetNames re-queries neither master.
      expect(mockPrisma.cryptoAsset.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.stockAsset.findMany).toHaveBeenCalledTimes(1);
    });

    it('seed read-through: a page row NOT covered by the name seed still resolves via the residual master query', async () => {
      mockPrisma.position.count.mockResolvedValue(2);
      // Two stock rows on the page: AAPL matched by name (seeded), MSFT got onto
      // the page by another criterion (e.g. remarks) so its name is NOT seeded.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'p-aapl',
          currentQuantity: D(0),
          canonicalSymbol: 'AAPL',
          ticker: 'AAPL',
        }),
        makePositionRow({
          id: 'p-msft',
          currentQuantity: D(0),
          canonicalSymbol: 'MSFT',
          ticker: 'MSFT',
        }),
      ]);
      // 1st findMany = the name lookup (matches only AAPL); 2nd = the residual
      // lookup resolveAssetNames must still issue for the un-seeded MSFT.
      mockPrisma.stockAsset.findMany
        .mockResolvedValueOnce([{ canonicalSymbol: 'AAPL', name: 'Apple Inc' }])
        .mockResolvedValueOnce([
          { canonicalSymbol: 'MSFT', name: 'Microsoft Corp' },
        ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        25,
        'Apple',
      );

      // exactly two stock queries: name lookup + residual for the un-seeded row.
      expect(mockPrisma.stockAsset.findMany).toHaveBeenCalledTimes(2);
      const residualWhere = (
        mockPrisma.stockAsset.findMany.mock.calls as [
          { where: { canonicalSymbol?: { in: string[] } } },
        ][]
      )[1][0].where;
      // residual queries ONLY the un-seeded key (AAPL came from the seed).
      expect(residualWhere.canonicalSymbol).toEqual({ in: ['MSFT'] });
      // both resolve correctly — seeded from the lookup, MSFT from the residual.
      expect(result.assetNames.get('p-aapl')).toBe('Apple Inc');
      expect(result.assetNames.get('p-msft')).toBe('Microsoft Corp');
    });

    it('realisedPnl (raw) path also resolves name matches and runs without error', async () => {
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue(
        makePortfolio({ currency: 'usd' }),
      );
      mockPrisma.$queryRaw.setFallback([
        { id: 'p-aapl', total_count: BigInt(1) },
      ]);
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({ id: 'p-aapl', currentQuantity: D(0) }),
      ]);
      mockPrisma.stockAsset.findMany.mockResolvedValue([
        { canonicalSymbol: 'AAPL', name: 'Apple Inc' },
      ]);
      mockPrisma.cryptoAsset.findMany.mockResolvedValue([]);

      const result = await service.getClosedPositions(
        'portfolio-1',
        'realisedPnl',
        'desc',
        1,
        25,
        'Apple',
      );

      // the raw path built + ran the name-clause SQL (mock returns the page)
      expect(mockPrisma.$queryRaw).toHaveBeenCalled();
      expect(result.positions.map((p) => p.id)).toEqual(['p-aapl']);
    });

    it('returns empty results when the realisedPnl raw query finds no rows', async () => {
      mockPrisma.$queryRaw.setFallback([]);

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
          { customName: { contains: 'cry', mode: 'insensitive' } },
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

    const whereOf = () =>
      (
        mockPrisma.position.count.mock.calls as [
          { where: Prisma.PositionWhereInput },
        ][]
      )[0][0].where;

    it('filter=wins adds realisedPnl > 0 to the where', async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.position.findMany.mockResolvedValue([]);
      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        50,
        undefined,
        'wins',
      );
      expect(whereOf()).toMatchObject({ realisedPnl: { gt: 0 } });
    });

    it('filter=losses adds realisedPnl < 0 to the where', async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.position.findMany.mockResolvedValue([]);
      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        50,
        undefined,
        'losses',
      );
      expect(whereOf()).toMatchObject({ realisedPnl: { lt: 0 } });
    });

    it('date range filters lastTransactionDate as a half-open instant range [gte, lt) (ADR-30)', async () => {
      mockPrisma.position.count.mockResolvedValue(0);
      mockPrisma.position.findMany.mockResolvedValue([]);
      // The frontend sends UTC instants already anchored to the journal tz —
      // e.g. for an Asia/Hong_Kong user filtering Mar 1 → Mar 31:
      //   dateFrom = HK Mar 1 00:00  = 2026-02-28T16:00Z
      //   dateTo   = HK Apr 1 00:00  = 2026-03-31T16:00Z (EXCLUSIVE upper)
      await service.getClosedPositions(
        'portfolio-1',
        'entryDate',
        'desc',
        1,
        50,
        undefined,
        'all',
        '2026-02-28T16:00:00.000Z',
        '2026-03-31T16:00:00.000Z',
      );
      const ltd = whereOf().lastTransactionDate as {
        not: null;
        gte: Date;
        lt: Date;
      };
      expect(ltd.not).toBeNull();
      expect(ltd.gte.toISOString()).toBe('2026-02-28T16:00:00.000Z');
      expect(ltd.lt.toISOString()).toBe('2026-03-31T16:00:00.000Z');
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
      // No events yet → inception is unknown, never a fabricated date.
      expect(m.inceptionDate).toBeNull();
      // No transactions → first-run flag false (drives the dashboard takeover).
      expect(m.hasTransactions).toBe(false);
    });

    it('hasTransactions = true when the portfolio has any non-deleted transaction', async () => {
      mockPrisma.transaction.findFirst.mockResolvedValue({ id: 'txn-1' });

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.hasTransactions).toBe(true);
      // Probes ONLY this portfolio's live (non-soft-deleted) transactions.
      const arg = (
        mockPrisma.transaction.findFirst.mock.calls as [
          { where: { portfolioId: string; deletedAt: null } },
        ][]
      )[0][0];
      expect(arg.where).toMatchObject({
        portfolioId: 'portfolio-1',
        deletedAt: null,
      });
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      // marketExposure = 10 × 120 = 1200
      // NAV = 500 + 1200 = 1700
      expect(m.marketExposure.toString()).toBe('1200');
      expect(m.nav.toString()).toBe('1700');
    });

    it('throws 503 PRICE_DATA_UNAVAILABLE (with the tickers) when a held position has no live price — never a partial NAV', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          ticker: 'AAPL',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
        makePositionRow({
          id: 'pos-2',
          ticker: 'GONE',
          canonicalSymbol: 'GONE',
          currentQuantity: D(5),
          averageEntryPrice: D(40),
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);
      // Only AAPL resolves — GONE stays missing after the poll window.
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );

      await expect(
        service.getPortfolioMetrics('portfolio-1'),
      ).rejects.toMatchObject({
        response: {
          errorCode: 'PRICE_DATA_UNAVAILABLE',
          tickers: ['GONE'],
        },
      });
    });

    it('throws 503 PRICE_DATA_UNAVAILABLE for a CUSTOM position with no observation (no manual price, no priced trade)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-custom',
          ticker: 'MYFUND',
          assetType: 'CUSTOM',
          canonicalSymbol: null,
          exchangeId: null,
          currentQuantity: D(10),
          averageEntryPrice: D(100),
          manualPrice: null,
          manualPriceUpdatedAt: null,
        }),
      ]);
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);

      await expect(
        service.getPortfolioMetrics('portfolio-1'),
      ).rejects.toMatchObject({
        response: {
          errorCode: 'PRICE_DATA_UNAVAILABLE',
          tickers: ['MYFUND'],
        },
      });
      // CUSTOM never reaches the market-data layer — the gap is local.
      expect(mockMarketData.getBatchPriceDetails).not.toHaveBeenCalled();
    });

    it('totalPnl = NAV − Σ lifetime flows at date-FX (NAV-identity)', async () => {
      // Open: AAPL × 10 @ avg 100, price 120 → marketValue 1200 USD.
      // Cash: 300 USD → NAV = 1500 USD.
      // Lifetime flow: DEPOSIT 1000 USD on 2025-01-01 → lifetimeFlows.total
      // = +1000 (signed, DEPOSIT positive).
      // totalPnl_new = 1500 − 1000 = 500 USD.
      // (PROFIT/COST cashflows already moved cash via the hooks → folded into
      // NAV — no explicit term needed in the new formula.)
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 300)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-01-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.nav.toString()).toBe('1500');
      expect(m.totalPnl.toString()).toBe('500');
    });

    it('totalPnl falls back to "0" on a §6.3 lifetime-flow FX gap (never fabricated)', async () => {
      // A lifetime DEPOSIT's own-date historical FX has not been backfilled
      // yet → externalFlowsInBaseAtDateFx returns null → totalPnl surfaces
      // "0" rather than fabricate a value from today's FX. Same gap policy
      // as ytdPnl / pnlSinceInceptionReturn. The flow currency is USD here
      // simply to keep the live `xirrFlows` series (which still uses today's
      // FX) from also exploding on a missing rate — the gap-fallback is
      // about the historical-FX resolver, not today's FX provider.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2018-01-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.externalFlowsInBaseAtDateFx.mockResolvedValue(null);

      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.totalPnl.toString()).toBe('0');
    });

    it('only DEPOSIT/WITHDRAWAL cashflows are pulled for the metrics computation', async () => {
      // PROFIT/COST hit Balance via the cash-effect hooks and are absorbed by
      // NAV in the new NAV-identity formula — they must not appear in the
      // cashflows query that feeds the lifetime / YTD external flow series.
      // DIVIDEND/OTHERS belong on Transaction (already in Position.realisedPnl
      // via the pnl-calculator) and must never be pulled here.
      await service.getPortfolioMetrics('portfolio-1');

      const cashflowQueryWhere = (
        mockPrisma.cashflow.findMany.mock.calls as [
          { where: { type: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(cashflowQueryWhere.type.in).toEqual(['DEPOSIT', 'WITHDRAWAL']);
    });

    it('totalPnl ≡ ytdPnl when every event is inside the YTD window (consistency identity)', async () => {
      // Locks the invariant that motivated the NAV-identity rewrite: with no
      // pre-Jan-1 events, both formulas reduce to NAV − Σ same-set-of-flows
      // and MUST agree to the cent. If a future change drifts the two
      // definitions (or a boundary-day event leaks into openingNav while
      // bypassing ytdFlows — the exact timezone-bug pattern), this test
      // fails loudly. Scenario: USD base, one mid-year DEPOSIT, NAV up to
      // 1500. openingNav = 0 (clean prior-year-end). lifetimeFlows.total =
      // ytdFlows.total = +1000. totalPnl = ytdPnl = 1500 − 1000 = 500.
      jest.useFakeTimers().setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-03-15T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.nav.toString()).toBe('1500');
      expect(m.totalPnl.toString()).toBe('500');
      expect(m.ytdPnl.toString()).toBe('500');
      expect(m.totalPnl.toString()).toBe(m.ytdPnl.toString());
      jest.useRealTimers();
    });

    it('totalPnl correctly absorbs PROFIT/COST cashflows through NAV (no explicit term)', async () => {
      // The new NAV-identity formula deliberately omits an explicit
      // PROFIT/COST adjustment — those cashflows are moved into Balance by
      // the cash-effect write-hooks, so NAV already reflects them. This test
      // proves the absorption: lifetimeFlows.total counts only the 1000 USD
      // DEPOSIT, but the user's cash balance includes the cumulative +60
      // PROFIT − 10 COST = +50 the hooks applied. So NAV = 1050, totalPnl =
      // 1050 − 1000 = 50 — exactly the net PROFIT − COST.
      //
      // Note: the cashflow.findMany mock returns PROFIT/COST rows so the
      // test exercises the defensive filter in lifetimeExternalFlows. In
      // production the query's WHERE clause filters them out at the DB.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1050)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
        {
          type: 'PROFIT',
          currency: 'USD',
          amount: D(60),
          date: new Date('2025-09-01T00:00:00.000Z'),
        },
        {
          type: 'COST',
          currency: 'USD',
          amount: D(10),
          date: new Date('2025-10-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.nav.toString()).toBe('1050');
      expect(m.totalPnl.toString()).toBe('50');

      // Witness the filter as a tested contract (not incidental): the
      // helper must have been called with ONLY the DEPOSIT row — PROFIT and
      // COST must not leak into the external-flow series.
      const lifetimeCallArgs = (
        mockNavHistory.externalFlowsInBaseAtDateFx.mock.calls as [
          string,
          { type: string }[],
        ][]
      )[0][1];
      expect(lifetimeCallArgs).toHaveLength(1);
      expect(lifetimeCallArgs[0].type).toBe('DEPOSIT');
    });

    it('totalPnl with ONLY PROFIT/COST and no deposits ever → totalPnl = NAV', async () => {
      // Locks the empty-flows fast path: `externalFlowsInBaseAtDateFx`
      // short-circuits to `{items:[], total:ZERO}` when the input array is
      // empty (no DB hit), so `lifetimeFlows.total = 0` and `totalPnl =
      // nav − 0 = nav`. All NAV in this scenario came from PROFIT − COST
      // moved into Balance by the cash-effect hooks → it IS all P&L.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 40)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'PROFIT',
          currency: 'USD',
          amount: D(50),
          date: new Date('2025-09-01T00:00:00.000Z'),
        },
        {
          type: 'COST',
          currency: 'USD',
          amount: D(10),
          date: new Date('2025-10-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.nav.toString()).toBe('40');
      expect(m.totalPnl.toString()).toBe('40');
    });

    it('totalPnl ≡ ytdPnl identity also holds under date-FX (multi-currency variant)', async () => {
      // Extends the consistency identity to the date-FX code path: HKD-base
      // portfolio, one mid-year USD DEPOSIT. The default mock for
      // `externalFlowsInBaseAtDateFx` returns `signedBase = amount` (DEPOSIT
      // +), so the date-FX numeric conversion is 1:1 here, but the helper
      // is still being driven — proving the identity isn't an artefact of a
      // pass-through-only path. NAV is set to 1500 (the live FX × current
      // balance is mocked out separately via getFXRates).
      jest.useFakeTimers().setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
      mockPrisma.portfolio.findUnique.mockResolvedValue(
        makePortfolio({ currency: 'HKD' }),
      );
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue(
        makePortfolio({ currency: 'HKD' }),
      );
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('HKD', 1500)]);
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { HKD: 1, USD: 1 },
      });
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-03-15T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.nav.toString()).toBe('1500');
      expect(m.totalPnl.toString()).toBe(m.ytdPnl.toString());
      expect(m.totalPnl.toString()).toBe('500');
      jest.useRealTimers();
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

    it('ytdReturn is null when prior-year-end NAV is a §6.3 gap (never a fabricated "0")', async () => {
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

      // The return *rate* is null on a data gap; ytdPnl (a value) keeps "0".
      expect(m.ytdReturn).toBeNull();
      expect(m.ytdPnl.toString()).toBe('0');
      // Opening snapshot is the *prior* year's 31 Dec close (windowed-return
      // baseline invariant), not the current year's 1 Jan.
      expect(mockNavHistory.getNavOnDate).toHaveBeenCalledWith(
        'portfolio-1',
        '2025-12-31',
      );
      jest.useRealTimers();
    });

    it('ytdReturn is null when a YTD flow has no historical FX (§6.3 gap)', async () => {
      // Opening NAV is fine, but a this-year flow needs a not-yet-backfilled
      // historical rate → externalFlowsInBaseAtDateFx returns null → never
      // fabricate from today's rate; the return rate surfaces null (ytdPnl "0").
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(900),
          date: new Date('2026-03-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));
      mockNavHistory.externalFlowsInBaseAtDateFx.mockResolvedValue(null);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturn).toBeNull();
      expect(m.ytdPnl.toString()).toBe('0');
      jest.useRealTimers();
    });

    it('ytdReturn is NON-annualised (de-annualised XIRR): no flows → (NAV − open) / open', async () => {
      // Opening 1000, live NAV 1100, no current-year flows → XIRR series
      // is [−1000 @ 1 Jan, +1100 @ now]. Solver finds the annualised r
      // satisfying (1 + r)^(period/365) = 1.1, then we de-annualise back:
      // (1 + r)^(period/365) − 1 = 0.1 → 10% — the ACTUAL period gain, NOT
      // the ~19% the raw annualised rate would report over ~6 months.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('100');
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(10, 4);
      jest.useRealTimers();
    });

    it('ytdReturn: deposit at 1 Jan, young account → 10% (full-period gain)', async () => {
      // Opening 0, deposit 1000 at 1 Jan (invested the whole period), live
      // NAV 1100. XIRR series [−1000 @ 1 Jan, +1100 @ now] → same closed form
      // as the no-flows mature case: (1 + r)^(period/365) = 1.1 →
      // de-annualised = 0.1 = 10%. Not annualised.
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

      expect(m.ytdPnl.toString()).toBe('100');
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(10, 4);
      jest.useRealTimers();
    });

    it('ytdReturn money-weights a mid-period deposit (de-annualised XIRR)', async () => {
      // Period 1 Jan → 2 Jul = 182 days. Deposit 1000 at 2 Apr (day 91, the
      // midpoint), live NAV 1100. Opening 0 → series = [−1000 @ 2 Apr,
      // +1100 @ now]. The capital "worked" for only half the period to grow
      // 10%: (1 + r)^(91/365) = 1.1 ⇒ (1 + r)^(182/365) = 1.1² = 1.21 →
      // de-annualised over the full period = 21%. (Compare a plain
      // un-weighted (1100/1000 − 1) = 10% — proves money-weighting; compare
      // a Modified-Dietz 20% — proves we are using the compounding form.)
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-04-02T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('100');
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(21, 4);
      jest.useRealTimers();
    });

    it('ytdReturn total loss → −100 via the deannualise total-loss branch', async () => {
      // Opening 1000, no flows, live NAV 0 → terminal flow omitted (nav ≤ 0),
      // series = [{ −1000 @ 1 Jan }] (all negative, single date). calculateXirr
      // returns null (no sign change); the deannualise helper's total-loss
      // branch fires (nav ≤ 0, all-negative series) → exactly −100%.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 0)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturn!.toString()).toBe('-100');
      jest.useRealTimers();
    });

    it('ytdReturn = "0" when the XIRR series has no sign change (undefined IRR)', async () => {
      // Opening 0, no flows, some live NAV → series = [{+nav @ now}] (a
      // single positive flow, no sign change) → calculateXirr returns null;
      // not the total-loss branch (nav > 0) → "0" fallback. No fabricated
      // number.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 500)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturn!.toString()).toBe('0');
      jest.useRealTimers();
    });

    it('ytd excludes external flows dated before 1 Jan (service-side date filter)', async () => {
      // A 2024 deposit must never reach externalFlowsInBaseAtDateFx. Opening 1000,
      // live NAV 1100, only a prior-year deposit → YTD flows empty →
      // ytdPnl = 1100 − 1000 − 0 = 100; ytdReturn = 100 / 1000 = 10%.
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

      // Two calls dispatched together via Promise.all in array order; jest's
      // mock.calls records invocation order (synchronous when Promise.all
      // schedules its inputs), so [0] = lifetime / [1] = YTD is guaranteed.
      const calls = mockNavHistory.externalFlowsInBaseAtDateFx.mock.calls as [
        string,
        unknown[],
      ][];
      expect(calls[0][1]).toHaveLength(1); // lifetime: 2024 deposit present
      expect(calls[1][1]).toHaveLength(0); // YTD: 2024 deposit filtered out
      expect(m.ytdPnl.toString()).toBe('100');
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(10, 4);
      jest.useRealTimers();
    });

    it('ytdReturn: a flow timestamped exactly at "now" earns nothing (just landed)', async () => {
      // Opening 1000; a 200 deposit dated exactly "now" — it has not been
      // invested for any time yet, so it cannot have earned a return. Live
      // NAV 1100 (the deposit just landed) → series = [−1000 @ 1 Jan,
      // −200 @ now, +1100 @ now] which collapses to [−1000 @ 1 Jan,
      // +900 @ now]: NPV solves to (1 + r)^(period/365) = 0.9, so
      // de-annualised = −0.1 = −10%. The instantaneous deposit drops out
      // of the implied rate naturally.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(200),
          date: new Date('2026-07-02T00:00:00.000Z'), // exactly "now"
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('-100');
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(-10, 4);
      jest.useRealTimers();
    });

    it('ytdReturn: WITHDRAWAL enters the XIRR series as positive (sign convention end-to-end)', async () => {
      // Opening 1000, single same-date WITHDRAWAL of 100 at 1 Jan, live NAV
      // 990. The withdrawal must be a POSITIVE flow in XIRR convention
      // (capital back to the investor), netting the opening to −900 at 1 Jan.
      // Series collapses to [−900 @ 1 Jan, +990 @ now]:
      //   (1 + r)^(period/365) = 990 / 900 = 1.1 → de-annualised = 10%.
      // If the sign were inverted the math would diverge sharply (∼ −10%
      // and the wrong direction), so this locks the convention end-to-end.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 990)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'WITHDRAWAL',
          currency: 'USD',
          amount: D(100),
          date: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('90'); // 990 − 1000 − (−100) = 90
      expect(parseFloat(m.ytdReturn!.toString())).toBeCloseTo(10, 4);
      jest.useRealTimers();
    });

    it('ytdPnl = (NAV − prior-year-end NAV) − net YTD flows: mature account, no flows', async () => {
      // Opening (prior year-end) 1000, live NAV 1100, no current-year flows
      // → ytdPnl = 1100 − 1000 − 0 = 100.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('100');
      jest.useRealTimers();
    });

    it('ytdPnl excludes intra-year external capital (the − netContribYtd term)', async () => {
      // Opening 1000, a 200 deposit this year, live NAV 1400 → the 200 is
      // capital, not profit: ytdPnl = 1400 − 1000 − 200 = 200 (the deposit
      // inside NAV is exactly cancelled by − net YTD flows).
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1400)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(200),
          date: new Date('2026-03-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('200');
      jest.useRealTimers();
    });

    it('ytdPnl nets a WITHDRAWAL back in (capital out is not a loss)', async () => {
      // Opening 1000, withdrew 300 this year, live NAV 800 → economic P&L is
      // 800 − 1000 − (−300) = +100, not −200: the withdrawal is returned
      // capital, not a loss.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'WITHDRAWAL',
          currency: 'USD',
          amount: D(300),
          date: new Date('2026-04-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('100');
      jest.useRealTimers();
    });

    it('ytdPnl handles a sub-1-year account (opening NAV 0)', async () => {
      // Account younger than this year: opening 0. Deposit 500 this year,
      // live NAV 600 → ytdPnl = 600 − 0 − 500 = 100.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 600)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(500),
          date: new Date('2026-02-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(0));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('100');
      jest.useRealTimers();
    });

    it('ytdPnl falls back to "0" on a §6.3 opening-NAV gap (never fabricated)', async () => {
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1500)]);
      mockNavHistory.getNavOnDate.mockResolvedValue(null); // gap

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdPnl.toString()).toBe('0');
    });

    it('pnlSinceInceptionReturn: single early deposit → de-annualised XIRR = 30%', async () => {
      // One DEPOSIT 1000 in 2024 + a PROFIT 300 (totalPnl 300, NAV 1300).
      // XIRR series [−1000 @ 2024-03-01, +1300 @ now] → (1+r)^(period/365)
      // = 1.3 → de-annualised over the same period = 0.3 = 30%. Holds for
      // any "now" (the de-annualisation period cancels the annualisation).
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1300)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2024-03-01T00:00:00.000Z'),
        },
        { type: 'PROFIT', currency: 'USD', amount: D(300) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.totalPnl.toString()).toBe('300');
      expect(parseFloat(m.pnlSinceInceptionReturn!.toString())).toBeCloseTo(
        30,
        4,
      );
    });

    it('pnlSinceInceptionReturn: a late deposit does NOT dilute the % (XIRR money-weighting)', async () => {
      // Two deposits: 1000 in 2023 and 1000 timed exactly at "now". PROFIT
      // 200 → totalPnl 200, NAV 2200. The XIRR series collapses to
      // [−1000 @ 2023-01-01, −1000 @ now, +2200 @ now] = [−1000 @ 2023-01-01,
      // +1200 @ now]: (1+r)^period = 1.2 → de-annualised = 20%. A simple
      // `totalPnl ÷ Σ deposits` would have given 200/2000 = 10% — the
      // recent deposit would dilute. XIRR's discounting prevents that: a
      // flow timed at "now" is its own opposite contribution at the terminal
      // date, so the late deposit nets out of the implied rate.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 2200)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2023-01-01T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-07-02T00:00:00.000Z'), // exactly "now"
        },
        { type: 'PROFIT', currency: 'USD', amount: D(200) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.totalPnl.toString()).toBe('200');
      expect(parseFloat(m.pnlSinceInceptionReturn!.toString())).toBeCloseTo(
        20,
        4,
      );
      jest.useRealTimers();
    });

    it('pnlSinceInceptionReturn: brand-new same-day account → "0" (no period to measure)', async () => {
      // The only lifetime flow is timed exactly at "now". Series =
      // [−1000 @ now, +1050 @ now] — every flow on the same date →
      // calculateXirr returns null (instantaneous return is undefined); not
      // the total-loss branch (nav > 0) → "0" fallback. Honest: no period
      // has elapsed yet, so there is nothing to measure.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1050)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-07-02T00:00:00.000Z'),
        },
        { type: 'PROFIT', currency: 'USD', amount: D(50) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.pnlSinceInceptionReturn!.toString()).toBe('0');
      jest.useRealTimers();
    });

    it('pnlSinceInceptionReturn: multiple deposits on the earliest date combine correctly', async () => {
      // Two deposits on 2024-03-01 totalling 1000 (the earliest date) +
      // PROFIT 100 → NAV 1100. Series collapses to [−1000 @ 2024-03-01,
      // +1100 @ now]: (1+r)^period = 1.1 → de-annualised = 10%. Locks that
      // same-day ties don't lose either flow.
      jest.useFakeTimers().setSystemTime(new Date('2026-07-02T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1100)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(600),
          date: new Date('2024-03-01T00:00:00.000Z'),
        },
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(400),
          date: new Date('2024-03-01T00:00:00.000Z'),
        },
        { type: 'PROFIT', currency: 'USD', amount: D(100) },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.totalPnl.toString()).toBe('100');
      expect(parseFloat(m.pnlSinceInceptionReturn!.toString())).toBeCloseTo(
        10,
        4,
      );
      jest.useRealTimers();
    });

    it('pnlSinceInceptionReturn is null when there are no lifetime external flows', async () => {
      // No DEPOSIT/WITHDRAWAL ⇒ no capital basis to measure a return against ⇒
      // null, never a fabricated "0" that would read as a real flat result.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 100)]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.pnlSinceInceptionReturn).toBeNull();
    });

    // ── Time-weighted returns (TWRR) ──────────────────────────────────────
    it('TWRR: computes both windows from one inception-spanning daily sweep', async () => {
      // Live NAV 1200. Prior-year-end anchor 1100. Inception sweep:
      //   2025-06-01 1000 → 2025-12-31 1100 → 2026-03-01 1150 → (now) 1200.
      // No intra-window flows ⇒ each window telescopes:
      //   inception = 1200/1000 − 1 = 20%; YTD = 1200/1100 − 1 ≈ 9.09%.
      jest.useFakeTimers().setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1200)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1100)); // prior-year-end
      mockNavHistory.earliestEventDay.mockResolvedValue('2025-06-01');
      mockNavHistory.getNavHistory.mockResolvedValue([
        { date: '2025-06-01', nav: '1000', pnl: '0' },
        { date: '2025-12-31', nav: '1100', pnl: '0' },
        { date: '2026-03-01', nav: '1150', pnl: '0' },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(parseFloat(m.pnlSinceInceptionReturnTwr!.toString())).toBeCloseTo(
        20,
        4,
      );
      expect(parseFloat(m.ytdReturnTwr!.toString())).toBeCloseTo(9.0909, 3);
      jest.useRealTimers();
    });

    it('TWRR: neutralises a mid-year deposit through the service wiring (→ 21% YTD)', async () => {
      // Opening 1000 → +10% → 1100, then a 5000 deposit lands (→6100, no market
      // move that day), then +10% → 6710 (live NAV). The deposit must NOT count
      // as performance: YTD TWR = 1.1 × 1.0 × 1.1 − 1 = 21%, independent of the
      // 5000 size (a money-weighted return would move with it).
      jest.useFakeTimers().setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 6710)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(5000),
          date: new Date('2026-03-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000)); // prior-year-end
      mockNavHistory.earliestEventDay.mockResolvedValue('2025-12-31');
      mockNavHistory.getNavHistory.mockResolvedValue([
        { date: '2025-12-31', nav: '1000', pnl: '0' },
        { date: '2026-02-01', nav: '1100', pnl: '0' },
        { date: '2026-03-01', nav: '6100', pnl: '0' },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(parseFloat(m.ytdReturnTwr!.toString())).toBeCloseTo(21, 4);
      jest.useRealTimers();
    });

    it('TWRR: the LIVE NAV is the terminal — a sweep row dated today is replaced, not double-counted', async () => {
      // The inception sweep includes a row for *today* with a STALE close (1150)
      // that differs from the live NAV (1200). The chain must end at the live
      // 1200 (filter `day < today` drops the sweep's today row), giving
      // 1200/1000 − 1 = 20% — not 1150-based, and not a spurious extra leg.
      jest.useFakeTimers().setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1200)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));
      mockNavHistory.earliestEventDay.mockResolvedValue('2025-06-01');
      mockNavHistory.getNavHistory.mockResolvedValue([
        { date: '2025-06-01', nav: '1000', pnl: '0' },
        { date: '2026-06-01', nav: '1150', pnl: '0' }, // today, stale close
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(parseFloat(m.pnlSinceInceptionReturnTwr!.toString())).toBeCloseTo(
        20,
        4,
      );
      jest.useRealTimers();
    });

    it('TWRR: lenient — chains across a sweep day omitted as a §6.3 NAV gap', async () => {
      // The sweep omits a mid-window day (a missing price/FX): inception series
      // jumps 1000 → 1200 with the hole simply linked. Result 1200/1000 − 1 =
      // 20%, i.e. the gap does not void the metric (lenient policy).
      jest.useFakeTimers().setSystemTime(new Date('2026-06-01T00:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1200)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));
      mockNavHistory.earliestEventDay.mockResolvedValue('2025-06-01');
      // 2026-03-01 is ABSENT (a gap the sweep omitted) — only the two ends remain.
      mockNavHistory.getNavHistory.mockResolvedValue([
        { date: '2025-06-01', nav: '1000', pnl: '0' },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(parseFloat(m.pnlSinceInceptionReturnTwr!.toString())).toBeCloseTo(
        20,
        4,
      );
      jest.useRealTimers();
    });

    it('TWRR: null for both windows on a §6.3 flow-FX gap (strict on flows)', async () => {
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1200)]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2025-06-01T00:00:00.000Z'),
        },
      ]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));
      mockNavHistory.earliestEventDay.mockResolvedValue('2025-06-01');
      mockNavHistory.getNavHistory.mockResolvedValue([
        { date: '2025-06-01', nav: '1000', pnl: '0' },
      ]);
      mockNavHistory.externalFlowsInBaseAtDateFx.mockResolvedValue(null); // gap

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturnTwr).toBeNull();
      expect(m.pnlSinceInceptionReturnTwr).toBeNull();
    });

    it('inceptionDate = earliestEventDay (the first transaction/cashflow/FX day)', async () => {
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1200)]);
      mockNavHistory.earliestEventDay.mockResolvedValue('2024-03-12');

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.inceptionDate).toBe('2024-03-12');
    });

    it('TWRR: null (no sweep) when the portfolio has no events', async () => {
      // earliestEventDay default is null → short-circuit, getNavHistory unused.
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 1000)]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.ytdReturnTwr).toBeNull();
      expect(m.pnlSinceInceptionReturnTwr).toBeNull();
      expect(mockNavHistory.getNavHistory).not.toHaveBeenCalled();
      expect(m.dayPnl).toBeNull();
      expect(m.dayPnlReturn).toBeNull();
    });

    // ── Day P&L (ADR-79) ──────────────────────────────────────────────────
    //
    // Shared setup: "now" is 2026-06-02, so the previous UTC day is 2026-06-01.
    // The sweep is the same array `computeTwrReturns` uses — the day P&L reads
    // yesterday's row out of it instead of making its own query.
    const dayPnlAt = (
      liveNav: number,
      sweep: { date: string; nav: string; pnl: string }[],
      earliest = '2025-06-01',
    ) => {
      jest.useFakeTimers().setSystemTime(new Date('2026-06-02T12:00:00.000Z'));
      mockPrisma.balance.findMany.mockResolvedValue([
        makeBalance('USD', liveNav),
      ]);
      mockNavHistory.earliestEventDay.mockResolvedValue(earliest);
      mockNavHistory.getNavHistory.mockResolvedValue(sweep);
    };

    it('dayPnl = live NAV − yesterday’s close; dayPnlReturn is a PERCENT', async () => {
      dayPnlAt(1100, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('100');
      expect(parseFloat(m.dayPnlReturn!.toString())).toBeCloseTo(10, 6);
      jest.useRealTimers();
    });

    it('dayPnl is a REAL "0" on a genuinely flat day (not a gap)', async () => {
      dayPnlAt(1000, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('0');
      expect(m.dayPnlReturn!.toString()).toBe('0');
      jest.useRealTimers();
    });

    it('a deposit made TODAY is capital, not profit — it is subtracted out', async () => {
      // Yesterday 1000, deposit 500 today, NAV now 1520 ⇒ real gain is 20.
      dayPnlAt(1520, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(500),
          date: new Date('2026-06-02T09:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('20');
      expect(parseFloat(m.dayPnlReturn!.toString())).toBeCloseTo(2, 6);
      jest.useRealTimers();
    });

    it('a FUTURE-dated deposit is subtracted too (Balance is credited at write time)', async () => {
      dayPnlAt(1520, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(500),
          date: new Date('2026-09-01T00:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('20');
      jest.useRealTimers();
    });

    it('a WITHDRAWAL made today is added back (capital out is not a loss)', async () => {
      // Yesterday 1000, withdrew 300 today, NAV now 720 ⇒ real gain is 20.
      dayPnlAt(720, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'WITHDRAWAL',
          currency: 'USD',
          amount: D(300),
          date: new Date('2026-06-02T09:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('20');
      jest.useRealTimers();
    });

    it('a deposit made YESTERDAY is already in yesterday’s close — not subtracted', async () => {
      dayPnlAt(1100, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(500),
          date: new Date('2026-06-01T23:59:59.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('100');
      jest.useRealTimers();
    });

    it('null when yesterday’s row is a §6.3 gap INSIDE the portfolio’s lifetime', async () => {
      // Sweep jumps 2026-05-30 → 2026-06-02; 2026-06-01 was never valued.
      dayPnlAt(1100, [
        { date: '2026-05-30', nav: '900', pnl: '0' },
        { date: '2026-06-02', nav: '1000', pnl: '0' },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl).toBeNull();
      expect(m.dayPnlReturn).toBeNull();
      jest.useRealTimers();
    });

    it('day 1: yesterday is BEFORE inception → a real value, and a null return', async () => {
      // Pre-inception days are deliberately never stored because that NAV is
      // provably 0 — an absent row there is not a gap.
      dayPnlAt(
        1100,
        [{ date: '2026-06-02', nav: '1100', pnl: '0' }],
        '2026-06-02',
      );

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('1100');
      expect(m.dayPnlReturn).toBeNull(); // base 0 → no measurable percent
      jest.useRealTimers();
    });

    it('a broken OLD lifetime flow FX does NOT blank today’s number', async () => {
      // `externalFlowsInBaseAtDateFx` nulls the WHOLE set when any one flow is
      // unvaluable. The day P&L must not depend on it at all — it values
      // today's flows from the LIVE rates instead.
      dayPnlAt(1100, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'EUR',
          amount: D(1000),
          date: new Date('2019-01-01T00:00:00.000Z'),
        },
      ]);
      // The LIVE rate exists (that is the `xirr` path); only the HISTORICAL
      // own-date rate for 2019 is missing.
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, EUR: 1 },
      });
      mockNavHistory.externalFlowsInBaseAtDateFx.mockImplementation(
        (_portfolioId: string, flows: { date: Date }[]) =>
          Promise.resolve(
            flows.length === 0 ? { items: [], total: D(0) } : null,
          ),
      );

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.pnlSinceInceptionReturn).toBeNull(); // the old gap still gaps
      expect(m.dayPnl!.toString()).toBe('100'); // today is still knowable
      jest.useRealTimers();
    });

    it('today’s foreign deposit is subtracted at the SAME live rate the NAV used', async () => {
      // Yesterday 1000 (base USD). A 100 EUR deposit lands today at the live
      // rate 1.2 → 120 base inside NAV. NAV now 1130 ⇒ real gain is 10.
      // Valuing the deposit at a historical fix (say 1.1) would leave a
      // fabricated 10 of FX "profit" — the whole size of the real move.
      dayPnlAt(1130, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'EUR',
          amount: D(100),
          date: new Date('2026-06-02T09:00:00.000Z'),
        },
      ]);
      mockMarketData.getFXRates.mockResolvedValue({
        rates: { USD: 1, EUR: 1.2 },
      });
      // A DIFFERENT historical rate: the day P&L must not use this path.
      mockNavHistory.externalFlowsInBaseAtDateFx.mockResolvedValue({
        items: [{ signedBase: D(110), date: new Date('2026-06-02') }],
        total: D(110),
      });

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('10');
      jest.useRealTimers();
    });

    it('the DEPOSIT/WITHDRAWAL guard holds if a PROFIT row ever reaches it', async () => {
      // ADR-07: PROFIT/COST are realised P&L, already absorbed into NAV by the
      // cash hooks — subtracting them as capital would erase them. The service
      // query already filters them out, so this pins the helper's OWN guard
      // (the second line of defence) against a future widening of that query.
      dayPnlAt(1100, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'PROFIT',
          currency: 'USD',
          amount: D(100),
          date: new Date('2026-06-02T09:00:00.000Z'),
        },
      ]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('100');
      jest.useRealTimers();
    });

    it('the inception sweep is fetched ONCE and shared by TWRR and the day P&L', async () => {
      // The whole point of lifting `getNavHistory` out of `computeTwrReturns`.
      // Without this assertion a future edit could quietly restore a second
      // inception-spanning sweep on the hottest dashboard endpoint, with every
      // other test still green.
      dayPnlAt(1100, [{ date: '2026-06-01', nav: '1000', pnl: '0' }]);
      mockNavHistory.getNavOnDate.mockResolvedValue(D(1000));

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(mockNavHistory.getNavHistory).toHaveBeenCalledTimes(1);
      expect(m.dayPnl!.toString()).toBe('100');
      expect(m.pnlSinceInceptionReturnTwr).not.toBeNull();
      jest.useRealTimers();
    });

    it('return is null (money kept) when yesterday’s NAV is not positive', async () => {
      dayPnlAt(50, [{ date: '2026-06-01', nav: '0', pnl: '0' }]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.dayPnl!.toString()).toBe('50');
      expect(m.dayPnlReturn).toBeNull();
      jest.useRealTimers();
    });

    it('exposurePercent = marketExposure ÷ NAV × 100', async () => {
      // AAPL ×10 @ price 120 → exposure 1200; cash 800 → NAV 2000 → 60%.
      mockPrisma.position.findMany.mockResolvedValue([
        makePositionRow({
          id: 'pos-1',
          currentQuantity: D(10),
          averageEntryPrice: D(100),
        }),
      ]);
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );
      mockPrisma.balance.findMany.mockResolvedValue([makeBalance('USD', 800)]);

      const m = await service.getPortfolioMetrics('portfolio-1');

      expect(m.marketExposure.toString()).toBe('1200');
      expect(m.nav.toString()).toBe('2000');
      expect(m.exposurePercent.toString()).toBe('60');
    });

    it('exposurePercent = "0" when NAV ≤ 0', async () => {
      const m = await service.getPortfolioMetrics('portfolio-1');
      expect(m.nav.toString()).toBe('0');
      expect(m.exposurePercent.toString()).toBe('0');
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
      //   totalPnl (NAV-identity, base USD) = NAV − Σ lifetime DEPOSIT/
      //     WITHDRAWAL at date-FX = 1726 − (+600 − 100) = 1226. The fixture's
      //     NAV is intentionally NOT tied back to deposits + per-event P&L
      //     (e.g. the 200 HKD cash balance has no matching deposit) — that
      //     mismatch is exactly the kind of multi-currency / off-the-books
      //     cash situation the NAV-identity form is designed to surface and
      //     the older per-event sum (250 + 43 + 6 = 299) silently swallowed.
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
      mockMarketData.getBatchPriceDetails.mockResolvedValue(
        rawPrices({ AAPL: 120 }),
      );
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
      expect(m.totalPnl.toString()).toBe('1226');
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
