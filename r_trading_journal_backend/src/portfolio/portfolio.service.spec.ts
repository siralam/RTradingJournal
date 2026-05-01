import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PortfolioService } from './portfolio.service';
import { PrismaService } from '../prisma/prisma.service';
import { MarketDataService } from '../market-data/market-data.service';

const D = (v: string | number) => new Prisma.Decimal(v);

const mockPrisma = {
  userSettings: { findUnique: jest.fn() },
  position: { findMany: jest.fn() },
  transaction: { findMany: jest.fn() },
  cashflow: { findMany: jest.fn() },
};

const mockMarketData = {
  getBatchPrices: jest.fn(),
  getFXRates: jest.fn(),
};

const baseDate = new Date('2026-01-01T00:00:00.000Z');

const positionRow = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'pos-aapl',
  userId: 'u1',
  ticker: 'AAPL',
  assetType: 'STOCK',
  exchange: 'NASDAQ',
  currency: 'USD',
  entryDate: baseDate,
  exitDate: null,
  initialStopLoss: D(90),
  currentStopLoss: D(140),
  tags: ['tech'],
  remarks: null,
  coinGeckoId: null,
  exchangeId: 'ex-us',
  canonicalSymbol: 'AAPL',
  createdAt: baseDate,
  ...overrides,
});

const transactionRow = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'txn-1',
  userId: 'u1',
  positionId: 'pos-aapl',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date: baseDate,
  quantity: D(10),
  price: D(100),
  fees: D(0),
  amount: D(0),
  remarks: null,
  tags: [],
  createdAt: baseDate,
  ...overrides,
});

const cashflowRow = (overrides: Partial<Record<string, unknown>> = {}) => ({
  id: 'cf-1',
  userId: 'u1',
  type: 'DEPOSIT',
  date: baseDate,
  currency: 'USD',
  amount: D(10000),
  remarks: null,
  tags: [],
  recurringCashflowId: null,
  createdAt: baseDate,
  ...overrides,
});

describe('PortfolioService.aggregate', () => {
  let service: PortfolioService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMarketData.getFXRates.mockResolvedValue({ base: 'USD', rates: {} });
    mockMarketData.getBatchPrices.mockResolvedValue({});
    mockPrisma.userSettings.findUnique.mockResolvedValue({
      currency: 'USD',
      rPercentage: D('1.0'),
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PortfolioService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: MarketDataService, useValue: mockMarketData },
      ],
    }).compile();
    service = module.get(PortfolioService);
  });

  it('returns empty positions and zero metrics when user has no data', async () => {
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);

    const result = await service.aggregate('u1');

    expect(result.positions).toEqual([]);
    expect(result.metrics.nav.toFixed()).toBe('0');
    expect(result.metrics.cashBalance.toFixed()).toBe('0');
    expect(result.metrics.marketExposure.toFixed()).toBe('0');
    expect(result.metrics.totalPnl.toFixed()).toBe('0');
    expect(result.metrics.twrr.toFixed()).toBe('0');
  });

  it('builds an enriched position with NAV-aware percentOfNav and positionSizeInR', async () => {
    mockPrisma.position.findMany.mockResolvedValue([positionRow()]);
    mockPrisma.transaction.findMany.mockResolvedValue([transactionRow()]);
    mockPrisma.cashflow.findMany.mockResolvedValue([cashflowRow()]);
    mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 150 });

    const result = await service.aggregate('u1');

    expect(result.positions).toHaveLength(1);
    const p = result.positions[0];
    expect(p.ticker).toBe('AAPL');
    expect(p.quantity.toFixed()).toBe('10');
    expect(p.currentPrice!.toFixed()).toBe('150');
    expect(p.marketValue.toFixed()).toBe('1500');
    expect(p.unrealisedPnl.toFixed()).toBe('500');
    expect(p.totalPnl.toFixed()).toBe('500');
    expect(p.isOpen).toBe(true);
    expect(p.tags).toEqual(['tech']);
    // cash = deposit 10000 − BUY cost 1000 = 9000
    // NAV = 9000 + exposure 1500 = 10500
    // percentOfNav = 1500 / 10500 * 100 ≈ 14.2857
    expect(p.percentOfNav.toFixed(4)).toBe('14.2857');
    // rValue = 10500 * 1 / 100 = 105; positionSizeInR = (100-90)*10/105 ≈ 0.9524
    expect(p.positionSizeInR!.toFixed(4)).toBe('0.9524');
    // riskInR = (150-140)*10/105 ≈ 0.9524
    expect(p.riskInR!.toFixed(4)).toBe('0.9524');

    expect(result.metrics.cashBalance.toFixed()).toBe('9000');
    expect(result.metrics.marketExposure.toFixed()).toBe('1500');
    expect(result.metrics.nav.toFixed()).toBe('10500');
    // twrr = (10500-10000)/10000*100 = 5
    expect(result.metrics.twrr.toFixed()).toBe('5');
  });

  it('passes coinGeckoId from position rows to getBatchPrices', async () => {
    mockPrisma.position.findMany.mockResolvedValue([
      positionRow({
        ticker: 'BTC',
        assetType: 'CRYPTO',
        exchange: '',
        currency: 'USD',
        coinGeckoId: 'bitcoin',
        exchangeId: null,
        canonicalSymbol: null,
      }),
    ]);
    mockPrisma.transaction.findMany.mockResolvedValue([
      transactionRow({ ticker: 'BTC', assetType: 'CRYPTO' }),
    ]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);

    await service.aggregate('u1');

    const calls = mockMarketData.getBatchPrices.mock.calls as Array<
      [Array<{ ticker: string; assetType: string; coinGeckoId?: string }>]
    >;
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toEqual([
      { ticker: 'BTC', assetType: 'CRYPTO', coinGeckoId: 'bitcoin' },
    ]);
  });

  it('converts non-base currency exposure via FX rates', async () => {
    mockPrisma.userSettings.findUnique.mockResolvedValue({
      currency: 'USD',
      rPercentage: D('1.0'),
    });
    mockPrisma.position.findMany.mockResolvedValue([
      positionRow({
        ticker: '2828.HK',
        currency: 'HKD',
        initialStopLoss: null,
        currentStopLoss: null,
      }),
    ]);
    mockPrisma.transaction.findMany.mockResolvedValue([
      transactionRow({ ticker: '2828.HK', quantity: D(100), price: D(10) }),
    ]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockMarketData.getBatchPrices.mockResolvedValue({ '2828.HK': 12 });
    mockMarketData.getFXRates.mockResolvedValue({
      base: 'USD',
      rates: { HKD: 0.128 },
    });

    const result = await service.aggregate('u1');
    const p = result.positions[0];
    // marketValue = 100 * 12 = 1200 HKD; * 0.128 = 153.6 USD
    expect(p.marketValueInBase.toFixed()).toBe('153.6');
    expect(result.metrics.marketExposure.toFixed()).toBe('153.6');
  });

  it('throws ServiceUnavailableException with FX_RATES_UNAVAILABLE when getFXRates rejects', async () => {
    mockPrisma.position.findMany.mockResolvedValue([positionRow()]);
    mockPrisma.transaction.findMany.mockResolvedValue([transactionRow()]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockMarketData.getBatchPrices.mockResolvedValue({ AAPL: 150 });
    mockMarketData.getFXRates.mockRejectedValue(new Error('FX unavailable'));

    await expect(service.aggregate('u1')).rejects.toMatchObject({
      response: { errorCode: 'FX_RATES_UNAVAILABLE' },
    });
  });

  it('uses default settings when UserSettings row is missing', async () => {
    mockPrisma.userSettings.findUnique.mockResolvedValue(null);
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);

    await service.aggregate('u1');
    expect(mockMarketData.getFXRates).toHaveBeenCalledWith('USD');
  });
});
