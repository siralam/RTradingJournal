import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NavHistoryService } from './nav-history.service';
import { PrismaService } from '../prisma/prisma.service';

const D = (n: number | string) => new Prisma.Decimal(n);

const mockPrisma = {
  transaction: { aggregate: jest.fn(), findMany: jest.fn() },
  cashflow: { aggregate: jest.fn(), findMany: jest.fn() },
  fXConversion: { aggregate: jest.fn(), findMany: jest.fn() },
  position: { findMany: jest.fn() },
  tag: { findFirst: jest.fn() },
  backfillState: { findMany: jest.fn() },
  stockSplitHistory: { findMany: jest.fn() },
  portfolio: { findUniqueOrThrow: jest.fn() },
  stockPriceHistory: { findMany: jest.fn() },
  cryptoPriceHistory: { findMany: jest.fn() },
  fxRateHistory: { findMany: jest.fn() },
  navSnapshot: { findMany: jest.fn(), createMany: jest.fn() },
  navSnapshotMeta: { findUnique: jest.fn() },
  // Raw DISTINCT ON seed query (latest close strictly before the window) +
  // the nav_snapshot_meta GREATEST upsert.
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
};

const minAgg = (date: Date | null) => ({ _min: { date } });
/** Anchor the portfolio's earliest event day (null = no events ever). */
const setEarliest = (iso: string | null) => {
  mockPrisma.transaction.aggregate.mockResolvedValue(
    minAgg(iso === null ? null : new Date(`${iso}T00:00:00.000Z`)),
  );
  mockPrisma.cashflow.aggregate.mockResolvedValue(minAgg(null));
  mockPrisma.fXConversion.aggregate.mockResolvedValue(minAgg(null));
};

/**
 * Make the snapshot-store mocks stateful: rows persisted via `createMany`
 * become visible to the post-recompute `findMany`, so a test can assert what
 * the store path actually SERVES (recompute → persist → read-back), not just
 * what it wrote. Returns the backing array (pre-seedable).
 */
function installStatefulStore(
  seed: { date: Date; nav: Prisma.Decimal; pnl: Prisma.Decimal }[] = [],
) {
  const stored = [...seed];
  mockPrisma.navSnapshot.createMany.mockImplementation(
    ({ data }: { data: (typeof stored)[number][] }) => {
      stored.push(...data);
      return Promise.resolve({ count: data.length });
    },
  );
  mockPrisma.navSnapshot.findMany.mockImplementation(() =>
    Promise.resolve(
      [...stored].sort((a, b) => a.date.getTime() - b.date.getTime()),
    ),
  );
  return stored;
}

describe('NavHistoryService', () => {
  let service: NavHistoryService;

  beforeEach(async () => {
    jest.clearAllMocks();
    // Default: no events ever → readers bypass the snapshot store and sweep
    // directly (trivial empty-portfolio series). Tests exercising the store
    // path anchor an inception day via `setEarliest(...)`.
    setEarliest(null);
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.stockSplitHistory.findMany.mockResolvedValue([]);
    mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
      currency: 'USD',
    });
    mockPrisma.transaction.findMany.mockResolvedValue([]);
    mockPrisma.cashflow.findMany.mockResolvedValue([]);
    mockPrisma.fXConversion.findMany.mockResolvedValue([]);
    mockPrisma.stockPriceHistory.findMany.mockResolvedValue([]);
    mockPrisma.cryptoPriceHistory.findMany.mockResolvedValue([]);
    mockPrisma.fxRateHistory.findMany.mockResolvedValue([]);
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.navSnapshot.findMany.mockResolvedValue([]);
    mockPrisma.navSnapshot.createMany.mockResolvedValue({ count: 0 });
    mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue(null);
    mockPrisma.$executeRaw.mockResolvedValue(1);
    // Run the persistence callback against the same mock client.
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: typeof mockPrisma) => unknown) => fn(mockPrisma),
    );
    mockPrisma.backfillState.findMany.mockResolvedValue([]);
    mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        NavHistoryService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();
    service = moduleRef.get(NavHistoryService);
  });

  describe('resolveRange', () => {
    it('defaults to a 365-day window ending today', () => {
      const { fromDate, toDate } = service.resolveRange(
        undefined,
        '2026-01-10',
      );
      expect(toDate).toBe('2026-01-10');
      expect(fromDate).toBe('2025-01-11'); // 364 days back, inclusive
    });

    it('rejects malformed dates', () => {
      expect(() => service.resolveRange('2026/01/01', '2026-01-10')).toThrow(
        BadRequestException,
      );
    });

    it('rejects a well-formed but invalid calendar date (no 500)', () => {
      expect(() => service.resolveRange('2026-02-31', '2026-03-01')).toThrow(
        /valid calendar date/i,
      );
      expect(() => service.resolveRange('2026-01-01', '2026-13-01')).toThrow(
        /valid calendar date/i,
      );
    });

    it('rejects a future `to`', () => {
      const d = new Date();
      d.setUTCFullYear(d.getUTCFullYear() + 1);
      const future = d.toISOString().slice(0, 10);
      expect(() => service.resolveRange(undefined, future)).toThrow(/future/i);
    });

    it('rejects from after to', () => {
      expect(() => service.resolveRange('2026-02-01', '2026-01-10')).toThrow(
        BadRequestException,
      );
    });

    it('rejects a pathologically large range', () => {
      expect(() => service.resolveRange('1900-01-01', '2026-01-10')).toThrow(
        /too large/i,
      );
    });
  });

  describe('getNavHistory (serves through the snapshot store)', () => {
    it('serializes stored Decimal points without recomputing when the frontier covers the window', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-01-02T00:00:00.000Z'),
      });
      mockPrisma.navSnapshot.findMany.mockResolvedValue([
        { date: new Date('2026-01-01T00:00:00.000Z'), nav: D(1), pnl: D(0) },
        // Postgres DECIMAL(65,30) round-trip scale — must serialize as '2.5'.
        {
          date: new Date('2026-01-02T00:00:00.000Z'),
          nav: D('2.500000000000000000000000000000'),
          pnl: D(0),
        },
      ]);

      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-02',
      );

      expect(res).toEqual([
        { date: '2026-01-01', nav: '1', pnl: '0' },
        { date: '2026-01-02', nav: '2.5', pnl: '0' },
      ]);
      // Pure lookup — the sweep never ran.
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
    });

    it('computes a no-events portfolio directly (real 0s, nothing memoized)', async () => {
      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-02',
      );

      expect(mockPrisma.transaction.findMany).toHaveBeenCalled();
      expect(res).toEqual([
        { date: '2026-01-01', nav: '0', pnl: '0' },
        { date: '2026-01-02', nav: '0', pnl: '0' },
      ]);
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });
  });

  it('end-to-end: a USD stock position values across the window (recompute → persist → serve)', async () => {
    setEarliest('2026-01-01');
    installStatefulStore();
    mockPrisma.position.findMany.mockResolvedValue([
      {
        id: 'p1',
        ticker: 'AAA',
        canonicalSymbol: 'AAA',
        cryptoAssetId: null,
        assetType: 'STOCK',
        currency: 'USD',
      },
    ]);
    mockPrisma.transaction.findMany.mockResolvedValue([
      {
        positionId: 'p1',
        type: 'BUY',
        date: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
        quantity: D(10),
        price: D(100),
        fees: D(0),
        amount: D(1000),
      },
    ]);
    mockPrisma.cashflow.findMany.mockResolvedValue([
      {
        type: 'DEPOSIT',
        currency: 'USD',
        amount: D(1000),
        date: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
      { ticker: 'AAA', date: new Date('2026-01-01T00:00:00Z'), close: D(110) },
    ]);

    const res = await service.getNavHistory('pf1', '2026-01-01', '2026-01-01');

    // cash: +1000 deposit −1000 buy = 0 ; holding 10 × 110 = 1100.
    // contrib = 1000 deposit → pnl = 1100 − 1000 = 100.
    expect(res).toEqual([{ date: '2026-01-01', nav: '1100', pnl: '100' }]);
  });

  describe('CUSTOM positions (ADR-51 synthetic price series)', () => {
    const customPosition = (overrides: Record<string, unknown> = {}) => ({
      id: 'custom-1',
      ticker: 'MYASSET',
      canonicalSymbol: null,
      cryptoAssetId: null,
      assetType: 'CUSTOM',
      currency: 'USD',
      manualPrice: null,
      manualPriceUpdatedAt: null,
      ...overrides,
    });
    const buy = (
      positionId: string,
      iso: string,
      quantity: number,
      price: number,
    ) => ({
      positionId,
      type: 'BUY',
      date: new Date(iso),
      createdAt: new Date(iso),
      quantity: D(quantity),
      price: D(price),
      fees: D(0),
      amount: D(quantity * price),
    });

    it('interpolates the portfolio NAV between the trade anchor and the manual anchor — no whole-day gap', async () => {
      setEarliest('2026-01-01');
      installStatefulStore();
      mockPrisma.position.findMany.mockResolvedValue([
        customPosition({
          manualPrice: D(12),
          manualPriceUpdatedAt: new Date('2026-01-03T09:00:00.000Z'),
        }),
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        buy('custom-1', '2026-01-01T10:00:00.000Z', 5, 10),
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(100),
          date: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);

      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-03',
      );

      // Anchors: (01-01, 10 — the BUY) → (01-03, 12 — the manual price).
      // Holding value 50 → 55 (interpolated 11) → 60; cash 100 − 50 = 50.
      // Contribution = 100 deposit → pnl = NAV − 100.
      expect(res).toEqual([
        { date: '2026-01-01', nav: '100', pnl: '0' },
        { date: '2026-01-02', nav: '105', pnl: '5' },
        { date: '2026-01-03', nav: '110', pnl: '10' },
      ]);
      // No history table is ever consulted for a CUSTOM-only portfolio.
      expect(mockPrisma.stockPriceHistory.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.stockSplitHistory.findMany).not.toHaveBeenCalled();
    });

    it('carries the last anchor flat forward (a stale manual price never drifts)', async () => {
      setEarliest('2026-01-01');
      installStatefulStore();
      mockPrisma.position.findMany.mockResolvedValue([
        customPosition({
          manualPrice: D(20),
          manualPriceUpdatedAt: new Date('2026-01-02T00:00:00.000Z'),
        }),
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        buy('custom-1', '2026-01-01T00:00:00.000Z', 1, 10),
      ]);

      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-04',
      );

      // Value 10 → 20, then flat 20, 20. Cash −10 (unfunded buy).
      expect(res).toEqual([
        { date: '2026-01-01', nav: '0', pnl: '0' },
        { date: '2026-01-02', nav: '10', pnl: '10' },
        { date: '2026-01-03', nav: '10', pnl: '10' },
        { date: '2026-01-04', nav: '10', pnl: '10' },
      ]);
    });

    it('a CUSTOM ticker colliding with a real stock symbol inherits neither its closes nor its splits', async () => {
      // Real AAPL stock + a CUSTOM position the user also named "AAPL",
      // held through an AAPL 2:1 split. The split must double ONLY the
      // stock's quantity; the CUSTOM position keeps its own trade-anchored
      // flat price (100) and quantity (10).
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'stock-1',
          ticker: 'AAPL',
          canonicalSymbol: 'AAPL',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
          manualPrice: null,
          manualPriceUpdatedAt: null,
        },
        customPosition({ id: 'custom-1', ticker: 'AAPL' }),
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        buy('stock-1', '2026-01-01T00:00:00.000Z', 10, 100),
        buy('custom-1', '2026-01-01T00:00:00.000Z', 10, 100),
      ]);
      mockPrisma.stockSplitHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAPL',
          exDate: new Date('2026-01-02T00:00:00.000Z'),
          ratio: D(2),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAPL',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(100),
        },
        {
          ticker: 'AAPL',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D(50), // post-split close
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-02',
      );

      // 01-01: stock 10×100 + custom 10×100 = 2000.
      // 01-02: stock 20×50 (split applied) + custom 10×100 (untouched) = 2000.
      // A leaked split/close would make the custom leg 20×100 or 10×50.
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '2000',
          pnl: '0',
          openedExposureToDate: '2000',
        },
        {
          date: '2026-01-02',
          nav: '2000',
          pnl: '0',
          openedExposureToDate: '2000',
        },
      ]);
      // Only the STOCK key is looked up in the history tables.
      const splitWhere = (
        mockPrisma.stockSplitHistory.findMany.mock.calls as [
          { where: { ticker: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(splitWhere.ticker.in).toEqual(['AAPL']);
    });

    it('a trade-only CUSTOM position (no manual price yet) is valued at its trade anchors', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([customPosition()]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        buy('custom-1', '2026-01-01T00:00:00.000Z', 10, 100),
        buy('custom-1', '2026-01-05T00:00:00.000Z', 10, 120),
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-05',
      );

      // Price interpolates 100 → 120 across the two BUY anchors; quantity
      // steps 10 → 20 on 01-05. Contributions: 1000, then +1200 (10 × 120).
      // 01-05: nav = 20 × 120 = 2400, pnl = 2400 − 2200 = 200 (the first
      // lot's +20/share gain — the fresh lot contributes zero).
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1000',
          pnl: '0',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1050',
          pnl: '50',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-03',
          nav: '1100',
          pnl: '100',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-04',
          nav: '1150',
          pnl: '150',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-05',
          nav: '2400',
          pnl: '200',
          openedExposureToDate: '2200',
        },
      ]);
    });
  });

  describe('suffix-capable history load (P2)', () => {
    it('seeds the resolver with the latest close strictly before the window', async () => {
      // The window has NO in-range close (the tail load returns []); the day
      // must still be valued via the seed row (last close 2026-02-27) that the
      // nearest-prior resolver carries forward. If the seed were not wired in,
      // the day would gap (price null) → empty series.
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-02-25T00:00:00Z'),
          createdAt: new Date('2026-02-25T00:00:00Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(1000),
        },
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-02-25T00:00:00Z'),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([]); // no in-window close
      mockPrisma.$queryRaw.mockResolvedValue([
        { key: 'AAA', date: new Date('2026-02-27T00:00:00Z'), value: D(110) },
      ]);

      const res = await service.getNavHistory(
        'pf1',
        '2026-03-02',
        '2026-03-02',
      );

      // holding 10 × seed-close 110 = 1100 ; cash net 0 ; contrib 1000.
      expect(res).toEqual([{ date: '2026-03-02', nav: '1100', pnl: '100' }]);
    });

    it('routes each asset class to its own seed (stock + crypto valued from their own seed rows)', async () => {
      // Two seed queries fire (stock then crypto, in Promise.all array order).
      // Each must receive ITS asset's rows and value the position from them —
      // a regression guard that the crypto seed path is wired and that the raw
      // result maps value→Decimal for both tables (not just stock).
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
        {
          id: 'p2',
          ticker: 'BTC',
          canonicalSymbol: null,
          cryptoAssetId: 'btc-id',
          assetType: 'CRYPTO',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-02-25T00:00:00Z'),
          createdAt: new Date('2026-02-25T00:00:00Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(1000),
        },
        {
          positionId: 'p2',
          type: 'BUY',
          date: new Date('2026-02-25T00:00:00Z'),
          createdAt: new Date('2026-02-25T00:00:00Z'),
          quantity: D(2),
          price: D(50000),
          fees: D(0),
          amount: D(100000),
        },
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(101000), // covers both buys exactly → cash nets to 0
          date: new Date('2026-02-25T00:00:00Z'),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([]); // no in-window closes
      mockPrisma.cryptoPriceHistory.findMany.mockResolvedValue([]);
      // Seed calls resolve in invocation order: stock first, crypto second.
      mockPrisma.$queryRaw
        .mockResolvedValueOnce([
          { key: 'AAA', date: new Date('2026-02-27T00:00:00Z'), value: D(110) },
        ])
        .mockResolvedValueOnce([
          {
            key: 'btc-id',
            date: new Date('2026-02-27T00:00:00Z'),
            value: D(60000),
          },
        ]);

      const res = await service.getNavHistory(
        'pf1',
        '2026-03-02',
        '2026-03-02',
      );

      // AAA 10 × 110 = 1100 ; BTC 2 × 60000 = 120000 → nav 121100.
      // contrib 101000 → pnl 20100. Crypto seed mis-routed → BTC would gap the
      // whole day (price null) and the series would be empty.
      expect(res).toEqual([
        { date: '2026-03-02', nav: '121100', pnl: '20100' },
      ]);
      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('lower-bounds the price tail load to the window (no inception over-load)', async () => {
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);

      await service.getNavHistory('pf1', '2026-03-01', '2026-03-05');

      const where = (
        mockPrisma.stockPriceHistory.findMany.mock.calls as [
          { where: { date: { gte: Date; lte: Date } } },
        ][]
      )[0][0].where;
      expect(where.date.gte).toEqual(new Date('2026-03-01T00:00:00.000Z'));
      expect(where.date.lte).toEqual(new Date('2026-03-05T23:59:59.999Z'));
    });

    it('issues a seed query only for keys that exist (none for an empty portfolio)', async () => {
      await service.getNavHistory('pf1', '2026-03-01', '2026-03-05');
      expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('keeps FX history FULL-loaded (no lower bound) for own-date flow conversion', async () => {
      // HKD base → the sweep needs HKD FX history. A pre-window external flow
      // is valued at ITS OWN date's FX, which can predate the window by years;
      // a lower-bounded/seeded FX load would mis-resolve it. So the FX query
      // must carry only an upper bound.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });

      await service.getNavHistory('pf1', '2026-03-01', '2026-03-05');

      const where = (
        mockPrisma.fxRateHistory.findMany.mock.calls as [
          { where: { date: Record<string, unknown> } },
        ][]
      )[0][0].where;
      expect('gte' in where.date).toBe(false);
      expect('lte' in where.date).toBe(true);
    });
  });

  describe('CRYPTO position currency FX (P1 regression)', () => {
    // A CRYPTO position's price is USD-quoted, but its BUY emits a CASH event
    // in the POSITION currency (EUR here). Valuing that cash balance needs
    // EUR FX history — the old key-collection loop only added the currency in
    // the non-CRYPTO branch, so EUR was never loaded, `toBase` resolved null,
    // and the WHOLE day gapped (empty series) — durably, via the snapshot
    // store. Fixture: BUY 1 BTC @ 45000 EUR (cash −45000 EUR), BTC close
    // 60000 USD on 2026-03-02, EUR 0.9 per USD → nav 60000 − 50000 = 10000.
    const installEurCryptoFixture = () => {
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'BTC',
          canonicalSymbol: null,
          cryptoAssetId: 'btc-id',
          assetType: 'CRYPTO',
          currency: 'EUR',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-02-25T00:00:00Z'),
          createdAt: new Date('2026-02-25T00:00:00Z'),
          quantity: D(1),
          price: D(45000), // EUR — leaves a −45000 EUR cash balance
          fees: D(0),
          amount: D(45000),
        },
      ]);
      mockPrisma.cryptoPriceHistory.findMany.mockResolvedValue([
        {
          cryptoAssetId: 'btc-id',
          date: new Date('2026-03-02T00:00:00Z'),
          priceUsd: D(60000),
        },
      ]);
      mockPrisma.fxRateHistory.findMany.mockResolvedValue([
        {
          quote: 'EUR',
          date: new Date('2026-03-01T00:00:00Z'),
          rate: D('0.9'), // EUR per 1 USD
        },
      ]);
    };

    it('loads FX history for a non-USD CRYPTO position currency (day is valued, not gapped)', async () => {
      installEurCryptoFixture();

      const res = await service.getNavHistory(
        'pf1',
        '2026-03-02',
        '2026-03-02',
      );

      // The FX load must actually request the crypto position's currency.
      const fxWhere = (
        mockPrisma.fxRateHistory.findMany.mock.calls as [
          { where: { quote: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(fxWhere.quote.in).toContain('EUR');

      // BTC 1 × 60000 USD; cash −45000 EUR ÷ 0.9 = −50000 USD → nav 10000.
      // No external flows → pnl = nav. Without the EUR FX series the day
      // would gap and the series would be [].
      expect(res).toEqual([{ date: '2026-03-02', nav: '10000', pnl: '10000' }]);
    });

    it('persists the day as a REAL snapshot row through the store path (the durable half)', async () => {
      // Same fixture, but through the memoizing `getDailyPoints` recompute
      // (real inception → cold-build): the valued day must land in
      // `nav_snapshot` as an actual row — under the old code it was a gap
      // that the advancing `computedThrough` watermark memoized FOREVER
      // (the FX facts already exist, so no ingestion event would ever evict).
      installEurCryptoFixture();
      setEarliest('2026-02-25');
      const stored = installStatefulStore();

      const res = await service.getNavHistory(
        'pf1',
        '2026-03-02',
        '2026-03-02',
      );

      // Served from the freshly-persisted store rows, correctly valued.
      expect(res).toEqual([{ date: '2026-03-02', nav: '10000', pnl: '10000' }]);
      // Persisted as a real row (03-02 only — the pre-close days 02-25..03-01
      // have no BTC close on/before and stay honest §6.3 gaps).
      expect(
        stored.map((r) => ({ day: r.date.toISOString().slice(0, 10) })),
      ).toEqual([{ day: '2026-03-02' }]);
      expect(stored[0].nav.toString()).toBe('10000');
    });
  });

  describe('getDailyPoints (NAV snapshot store, P3)', () => {
    const asStr = (pts: { date: string; nav: { toString(): string } }[]) =>
      pts.map((p) => ({ date: p.date, nav: p.nav.toString() }));

    it('serves a pure lookup when the frontier already covers `to` (no recompute)', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-03-31T00:00:00.000Z'),
      });
      mockPrisma.navSnapshot.findMany.mockResolvedValue([
        { date: new Date('2026-03-10T00:00:00.000Z'), nav: D(100), pnl: D(5) },
      ]);

      const res = await service.getDailyPoints(
        'pf1',
        '2026-03-01',
        '2026-03-15',
      );

      expect(asStr(res)).toEqual([{ date: '2026-03-10', nav: '100' }]);
      // frontier >= to → no sweep, no persist.
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });

    it('preserves gaps: a missing day inside the frontier is NOT fabricated', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-03-31T00:00:00.000Z'),
      });
      // Day 2026-03-02 has no row (a §6.3 gap); it must stay absent.
      mockPrisma.navSnapshot.findMany.mockResolvedValue([
        { date: new Date('2026-03-01T00:00:00.000Z'), nav: D(10), pnl: D(0) },
        { date: new Date('2026-03-03T00:00:00.000Z'), nav: D(12), pnl: D(2) },
      ]);

      const res = await service.getDailyPoints(
        'pf1',
        '2026-03-01',
        '2026-03-03',
      );

      expect(res.map((p) => p.date)).toEqual(['2026-03-01', '2026-03-03']);
    });

    it('cold-builds from inception, persists with base currency + skipDuplicates', async () => {
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue(null);

      await service.getDailyPoints('pf1', '2026-03-01', '2026-03-05');

      // The empty portfolio sweep emits real-0 rows for each day; persist them.
      expect(mockPrisma.transaction.findMany).toHaveBeenCalled(); // recompute ran
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      // Two raw statements inside the locked tx: the advisory lock, then meta.
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(2);
      const lockCall = mockPrisma.$executeRaw.mock.calls[0] as [
        string[],
        string,
      ];
      expect(lockCall[0].join('')).toContain('pg_advisory_xact_lock');
      expect(lockCall[1]).toBe('pf1');
      const createArg = (
        mockPrisma.navSnapshot.createMany.mock.calls as [
          { data: { baseCurrency: string }[]; skipDuplicates: boolean },
        ][]
      )[0][0];
      expect(createArg.skipDuplicates).toBe(true);
      expect(createArg.data.every((d) => d.baseCurrency === 'USD')).toBe(true);
    });

    it('acquires the advisory lock BEFORE the sweep reads (race fix ordering)', async () => {
      // Option B: compute + persist happen under the per-portfolio lock, so an
      // eviction cannot interleave between them. The lock therefore MUST be
      // taken before the sweep starts reading — assert the invocation order.
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue(null);

      await service.getDailyPoints('pf1', '2026-03-01', '2026-03-05');

      const lockOrder = mockPrisma.$executeRaw.mock.invocationCallOrder[0]; // the advisory lock
      const firstSweepReadOrder =
        mockPrisma.transaction.findMany.mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(firstSweepReadOrder);
    });

    it('extends only the tail [frontier+1, to], not the whole inception span', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-03-10T00:00:00.000Z'),
      });
      // A stock position so the sweep loads price history — its lower bound
      // reveals the recompute start.
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);

      await service.getDailyPoints('pf1', '2026-01-15', '2026-03-15');

      const where = (
        mockPrisma.stockPriceHistory.findMany.mock.calls as [
          { where: { date: { gte: Date } } },
        ][]
      )[0][0].where;
      // recomputeStart = nextDay(frontier 2026-03-10) = 2026-03-11 — NOT 2026-01-15.
      expect(where.date.gte).toEqual(new Date('2026-03-11T00:00:00.000Z'));
      expect(mockPrisma.navSnapshot.createMany).toHaveBeenCalled();
    });

    it('§6.3 self-heal: a formerly-gap day is served once eviction lowered the frontier and the fill exists (P4c)', async () => {
      // History: 2026-03-02 had no price → §6.3 gap (no row) under a frontier
      // that once covered it. A late backfill then ingested 03-02..03-03 and
      // the fact listener evicted `>= 03-02` (rows deleted, watermark lowered
      // to 03-01). This test starts from that post-eviction state and asserts
      // the next read recomputes the tail and serves the formerly-gap day —
      // the full gap→fill self-heal loop.
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-03-01T00:00:00.000Z'),
      });
      installStatefulStore([
        {
          date: new Date('2026-03-01T00:00:00.000Z'),
          nav: D(1100),
          pnl: D(100),
        },
      ]);
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-03-01T00:00:00Z'),
          createdAt: new Date('2026-03-01T00:00:00Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(1000),
        },
      ]);
      mockPrisma.cashflow.findMany.mockResolvedValue([
        {
          type: 'DEPOSIT',
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-03-01T00:00:00Z'),
        },
      ]);
      // The late fill: closes now exist for the formerly-gap days.
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-03-02T00:00:00Z'),
          close: D(112),
        },
        {
          ticker: 'AAA',
          date: new Date('2026-03-03T00:00:00Z'),
          close: D(115),
        },
      ]);

      const res = await service.getDailyPoints(
        'pf1',
        '2026-03-01',
        '2026-03-03',
      );

      // 03-01 from the store; 03-02 (formerly a gap) + 03-03 recomputed from
      // the filled closes — cash 0, holding 10 × close.
      expect(asStr(res)).toEqual([
        { date: '2026-03-01', nav: '1100' },
        { date: '2026-03-02', nav: '1120' },
        { date: '2026-03-03', nav: '1150' },
      ]);
      // The healed days are persisted (memoized) again.
      const persisted = (
        mockPrisma.navSnapshot.createMany.mock.calls as [
          { data: { date: Date }[] },
        ][]
      )[0][0].data.map((d) => d.date.toISOString().slice(0, 10));
      expect(persisted).toEqual(['2026-03-02', '2026-03-03']);
    });

    it('returns pre-inception days as real 0 via the sweep, without touching the store', async () => {
      setEarliest('2026-03-01');

      const res = await service.getDailyPoints(
        'pf1',
        '2026-02-15',
        '2026-02-15',
      );

      expect(asStr(res)).toEqual([{ date: '2026-02-15', nav: '0' }]);
      // Entirely before the first event → no meta read, no persist.
      expect(mockPrisma.navSnapshotMeta.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });

    it('bypasses the store entirely when the portfolio has no events', async () => {
      setEarliest(null);

      const res = await service.getDailyPoints(
        'pf1',
        '2026-03-01',
        '2026-03-02',
      );

      expect(asStr(res)).toEqual([
        { date: '2026-03-01', nav: '0' },
        { date: '2026-03-02', nav: '0' },
      ]);
      expect(mockPrisma.navSnapshotMeta.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });

    it('merges a pre-inception 0 slice ahead of the memoized window', async () => {
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-03-03T00:00:00.000Z'), // covers `to`
      });
      mockPrisma.navSnapshot.findMany.mockResolvedValue([
        { date: new Date('2026-03-01T00:00:00.000Z'), nav: D(0), pnl: D(0) },
        { date: new Date('2026-03-03T00:00:00.000Z'), nav: D(7), pnl: D(1) },
      ]);

      const res = await service.getDailyPoints(
        'pf1',
        '2026-02-27',
        '2026-03-03',
      );

      // [02-27, 02-28] are pre-inception real-0 (from the sweep); [03-01, 03-03]
      // from the store (03-02 a gap). Frontier covers `to` → no persist.
      expect(res.map((p) => p.date)).toEqual([
        '2026-02-27',
        '2026-02-28',
        '2026-03-01',
        '2026-03-03',
      ]);
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });

    it('advances the watermark to `to` even when the recomputed tail is all gaps (no rows)', async () => {
      // A held STOCK position with NO price at all → every day is a §6.3 gap →
      // computeSeries returns []. The frontier must STILL advance to `to`, or
      // every subsequent read would re-recompute the same empty tail forever.
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue(null);
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-03-01T00:00:00Z'),
          createdAt: new Date('2026-03-01T00:00:00Z'),
          quantity: D(1),
          price: D(100),
          fees: D(0),
          amount: D(100),
        },
      ]);
      // no price history at all → held position cannot be valued → gap every day

      const res = await service.getDailyPoints(
        'pf1',
        '2026-03-01',
        '2026-03-05',
      );

      expect(res).toEqual([]); // all gaps, nothing fabricated
      // No rows to write, but the meta upsert still fires carrying `through = to`.
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
      // calls[0] is the advisory lock; calls[1] is the meta upsert.
      const execArgs = mockPrisma.$executeRaw.mock.calls[1] as unknown[];
      // tagged-template args: [strings, portfolioId, baseCurrency, through]
      expect(execArgs[3]).toBe('2026-03-05');
    });

    it('clamps recompute to `earliest` when the frontier sits below earliest-1', async () => {
      // Pathological-but-reachable state (a soft-deleted first event advanced
      // `earliest` while a prior eviction left the frontier far below it): the
      // recompute must NOT dip into pre-inception days and memoize their 0s.
      setEarliest('2026-03-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-01-10T00:00:00.000Z'), // < earliest - 1
      });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);

      await service.getDailyPoints('pf1', '2026-03-01', '2026-03-05');

      const where = (
        mockPrisma.stockPriceHistory.findMany.mock.calls as [
          { where: { date: { gte: Date } } },
        ][]
      )[0][0].where;
      // recomputeStart clamped to earliest (2026-03-01), NOT nextDay(frontier)
      // = 2026-01-11.
      expect(where.date.gte).toEqual(new Date('2026-03-01T00:00:00.000Z'));
    });

    it('re-reads the watermark UNDER the lock so an eviction that lands first is covered (race fix)', async () => {
      // The race: read the frontier optimistically (high), an eviction commits
      // and pulls it back, THEN we recompute. If recomputeStart came from the
      // optimistic frontier we would skip the evicted mid-range days yet still
      // advance the watermark over them → a permanent hole. The fix re-reads the
      // frontier inside the lock, so recomputeStart follows the LOWERED frontier.
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique
        .mockResolvedValueOnce({
          computedThrough: new Date('2026-03-31T00:00:00.000Z'), // optimistic (pre-eviction)
        })
        .mockResolvedValueOnce({
          computedThrough: new Date('2026-03-14T00:00:00.000Z'), // under-lock (post-eviction)
        });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);

      // to (04-10) is past the optimistic frontier → recompute is entered.
      await service.getDailyPoints('pf1', '2026-03-01', '2026-04-10');

      const where = (
        mockPrisma.stockPriceHistory.findMany.mock.calls as [
          { where: { date: { gte: Date } } },
        ][]
      )[0][0].where;
      // recomputeStart = nextDay(LOCKED frontier 03-14) = 03-15 (covers the
      // evicted [03-15, 03-31]) — NOT nextDay(optimistic 03-31) = 04-01.
      expect(where.date.gte).toEqual(new Date('2026-03-15T00:00:00.000Z'));
    });
  });

  describe('getNavOnDate (via the snapshot store)', () => {
    it('returns a real 0 for an empty (no-events) portfolio day, bypassing the store', async () => {
      // Empty portfolio -> a genuinely empty day is a real 0 (§6.3), not a gap.
      const nav = await service.getNavOnDate('pf1', '2026-01-01');

      expect(nav).not.toBeNull();
      expect(nav!.toString()).toBe('0');
      // Nothing to invalidate -> never memoized.
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
    });

    it('returns null on a §6.3 gap day and still advances the frontier (no sentinel, no 0)', async () => {
      // Held STOCK position but no price history -> the day cannot be valued
      // -> sweep omits it -> null (never 0). The watermark still advances so
      // the gap is not re-swept on every read.
      setEarliest('2026-01-01');
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T00:00:00Z'),
          createdAt: new Date('2026-01-01T00:00:00Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(1000),
        },
      ]);

      const nav = await service.getNavOnDate('pf1', '2026-01-01');

      expect(nav).toBeNull();
      // No row was fabricated for the gap day…
      expect(mockPrisma.navSnapshot.createMany).not.toHaveBeenCalled();
      // …but the frontier upsert ran (advisory lock + meta GREATEST).
      const raw = JSON.stringify(mockPrisma.$executeRaw.mock.calls);
      expect(raw).toContain('nav_snapshot_meta');
    });

    it('serves a stored day as a lookup without recomputing', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-01-05T00:00:00.000Z'),
      });
      mockPrisma.navSnapshot.findMany.mockResolvedValue([
        {
          date: new Date('2026-01-03T00:00:00.000Z'),
          nav: D('1234.5'),
          pnl: D(0),
        },
      ]);

      const nav = await service.getNavOnDate('pf1', '2026-01-03');

      expect(nav!.toString()).toBe('1234.5');
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
    });

    it('serves a no-row day inside the frontier as null without recomputing', async () => {
      setEarliest('2026-01-01');
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-01-05T00:00:00.000Z'),
      });
      // Frontier covers the day, but it has no row -> a genuine §6.3 gap.
      mockPrisma.navSnapshot.findMany.mockResolvedValue([]);

      const nav = await service.getNavOnDate('pf1', '2026-01-03');

      expect(nav).toBeNull();
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
    });

    it("reads under the CURRENT base currency, so a base switch never reuses another base's rows (ADR-32)", async () => {
      setEarliest('2026-01-01');
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });
      mockPrisma.navSnapshotMeta.findUnique.mockResolvedValue({
        computedThrough: new Date('2026-01-05T00:00:00.000Z'),
      });

      await service.getNavOnDate('pf1', '2026-01-03');

      // Per-base rows: both the meta watermark and the row read are keyed by
      // the portfolio's CURRENT base; the old base's rows simply stop matching.
      const metaWhere = (
        mockPrisma.navSnapshotMeta.findUnique.mock.calls as [
          { where: { portfolioId_baseCurrency: { baseCurrency: string } } },
        ][]
      )[0][0].where;
      expect(metaWhere.portfolioId_baseCurrency.baseCurrency).toBe('HKD');
      const rowsWhere = (
        mockPrisma.navSnapshot.findMany.mock.calls as [
          { where: { baseCurrency: string } },
        ][]
      )[0][0].where;
      expect(rowsWhere.baseCurrency).toBe('HKD');
    });
  });

  describe('externalFlowsInBaseAtDateFx', () => {
    it('returns the empty result for no flows (no DB hit)', async () => {
      const res = await service.externalFlowsInBaseAtDateFx('pf1', []);
      expect(res).not.toBeNull();
      expect(res!.items).toEqual([]);
      expect(res!.total.toString()).toBe('0');
      expect(mockPrisma.portfolio.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(mockPrisma.fxRateHistory.findMany).not.toHaveBeenCalled();
    });

    it('signs flows (DEPOSIT +, WITHDRAWAL −) and sums in base; no FX hit for base-currency', async () => {
      // Base USD, all flows USD → no fx_rate_history needed (fast path).
      const res = await service.externalFlowsInBaseAtDateFx('pf1', [
        {
          currency: 'USD',
          amount: D(1000),
          date: new Date('2026-02-01T00:00:00Z'),
          type: 'DEPOSIT',
        },
        {
          currency: 'USD',
          amount: D(300),
          date: new Date('2026-04-01T00:00:00Z'),
          type: 'WITHDRAWAL',
        },
      ]);

      expect(res).not.toBeNull();
      expect(res!.total.toString()).toBe('700'); // +1000 − 300
      expect(res!.items.map((i) => i.signedBase.toString())).toEqual([
        '1000',
        '-300',
      ]);
      expect(mockPrisma.fxRateHistory.findMany).not.toHaveBeenCalled();
    });

    it('converts non-base flows at their own-date historical FX via USD pivot', async () => {
      // Base HKD. EUR deposit on 2026-03-01: USD/EUR = 0.9 (i.e. 0.9 EUR per
      // USD), USD/HKD = 7.8 → 100 EUR × 7.8 / 0.9 = 866.6666… HKD.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });
      mockPrisma.fxRateHistory.findMany.mockResolvedValue([
        {
          quote: 'EUR',
          date: new Date('2026-03-01T00:00:00Z'),
          rate: D('0.9'),
        },
        {
          quote: 'HKD',
          date: new Date('2026-03-01T00:00:00Z'),
          rate: D('7.8'),
        },
      ]);

      const res = await service.externalFlowsInBaseAtDateFx('pf1', [
        {
          currency: 'EUR',
          amount: D(100),
          date: new Date('2026-03-01T00:00:00Z'),
          type: 'DEPOSIT',
        },
      ]);

      expect(res).not.toBeNull();
      // 100 × 7.8 ÷ 0.9
      expect(parseFloat(res!.total.toString())).toBeCloseTo(866.6666667, 4);
    });

    it('returns null when any flow needs a historical FX that is missing (gap)', async () => {
      // Base USD, EUR deposit but fx_rate_history has no EUR row → unconvertible.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'USD',
      });
      mockPrisma.fxRateHistory.findMany.mockResolvedValue([]);

      const res = await service.externalFlowsInBaseAtDateFx('pf1', [
        {
          currency: 'EUR',
          amount: D(100),
          date: new Date('2026-03-01T00:00:00Z'),
          type: 'DEPOSIT',
        },
      ]);

      expect(res).toBeNull();
    });

    it('carry-forward: uses the most recent rate on/before the flow date', async () => {
      // Base USD; EUR flow on 2026-03-15, history has 2026-03-10 (latest ≤ flow).
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'USD',
      });
      mockPrisma.fxRateHistory.findMany.mockResolvedValue([
        {
          quote: 'EUR',
          date: new Date('2026-02-01T00:00:00Z'),
          rate: D('0.8'),
        },
        {
          quote: 'EUR',
          date: new Date('2026-03-10T00:00:00Z'),
          rate: D('0.9'),
        },
      ]);

      const res = await service.externalFlowsInBaseAtDateFx('pf1', [
        {
          currency: 'EUR',
          amount: D(90),
          date: new Date('2026-03-15T00:00:00Z'),
          type: 'DEPOSIT',
        },
      ]);

      // 90 EUR ÷ 0.9 = 100 USD (carry-forward picks the 2026-03-10 rate).
      expect(res!.total.toString()).toBe('100');
    });
  });

  describe('getPendingBackfills', () => {
    it('returns [] when the portfolio has no positions and a USD base (no FX history needed)', async () => {
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'USD',
      });
      mockPrisma.position.findMany.mockResolvedValue([]);

      const pending = await service.getPendingBackfills('portfolio-1');

      expect(pending).toEqual([]);
      // No keys to look up → no DB hit on backfillState.
      expect(mockPrisma.backfillState.findMany).not.toHaveBeenCalled();
    });

    it('returns [] when every dependent key is DONE / EXHAUSTED', async () => {
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'USD',
      });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          ticker: 'AAPL',
          canonicalSymbol: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      // Backfill query only ever returns PENDING/IN_PROGRESS rows because the
      // service filters with `status IN [...]`. A DONE world ⇒ empty result.
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      const pending = await service.getPendingBackfills('portfolio-1');

      expect(pending).toEqual([]);
      const whereArg = (
        mockPrisma.backfillState.findMany.mock.calls as [
          { where: { status: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(whereArg.status.in).toEqual(['PENDING', 'IN_PROGRESS']);
    });

    it('returns PENDING + IN_PROGRESS keys with `since = backfill_state.updatedAt`', async () => {
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'USD',
      });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          ticker: 'TSLA',
          canonicalSymbol: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
        {
          ticker: 'BTC',
          canonicalSymbol: null,
          cryptoAssetId: 'btc-id',
          assetType: 'CRYPTO',
          currency: 'USD',
        },
        {
          ticker: '2828',
          canonicalSymbol: null,
          assetType: 'STOCK',
          currency: 'HKD',
        },
      ]);
      const tslaSince = new Date('2026-05-22T07:00:00.000Z');
      const hkdSince = new Date('2026-05-22T07:14:08.000Z');
      mockPrisma.backfillState.findMany.mockResolvedValue([
        { key: 'TSLA', updatedAt: tslaSince },
        { key: 'HKD', updatedAt: hkdSince },
      ]);

      const pending = await service.getPendingBackfills('portfolio-1');

      // ISO strings; preserves DB-side ordering (updatedAt asc).
      expect(pending).toEqual([
        { key: 'TSLA', since: '2026-05-22T07:00:00.000Z' },
        { key: 'HKD', since: '2026-05-22T07:14:08.000Z' },
      ]);
      // The lookup includes every backfill key the portfolio depends on
      // via `collectFactKeys`: positions' canonicalSymbol/ticker, crypto-id,
      // and every position currency.
      const findManyCall = (
        mockPrisma.backfillState.findMany.mock.calls as [
          {
            where: { key: { in: string[] } };
            orderBy: { updatedAt: 'asc' | 'desc' };
          },
        ][]
      )[0][0];
      expect(new Set(findManyCall.where.key.in)).toEqual(
        new Set(['TSLA', 'btc-id', '2828', 'USD', 'HKD']),
      );
      // Lock `orderBy: { updatedAt: 'asc' }` — the DTO contract documents
      // `since` as "when this key entered or was last touched in its
      // current state", so oldest-first is the natural UI ordering and a
      // refactor must not silently drop it.
      expect(findManyCall.orderBy).toEqual({ updatedAt: 'asc' });
    });

    it('includes the portfolio base currency in the dependent-keys set when non-USD', async () => {
      // Even with no positions, an HKD-base portfolio needs HKD's FX
      // history for every base-conversion in the sweep. So an unfilled
      // HKD backfill must surface as pending.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });
      mockPrisma.position.findMany.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([
        { key: 'HKD', updatedAt: new Date('2026-05-22T07:00:00.000Z') },
      ]);

      const pending = await service.getPendingBackfills('portfolio-1');

      expect(pending).toEqual([
        { key: 'HKD', since: '2026-05-22T07:00:00.000Z' },
      ]);
      const whereArg = (
        mockPrisma.backfillState.findMany.mock.calls as [
          { where: { key: { in: string[] } } },
        ][]
      )[0][0].where;
      expect(whereArg.key.in).toContain('HKD');
    });
  });

  describe('earliestEventDay', () => {
    it('returns the earliest UTC day across transactions / cashflows / FX', async () => {
      mockPrisma.transaction.aggregate.mockResolvedValue(
        minAgg(new Date('2025-03-10T08:00:00.000Z')),
      );
      mockPrisma.cashflow.aggregate.mockResolvedValue(
        minAgg(new Date('2024-11-02T23:30:00.000Z')), // earliest
      );
      mockPrisma.fXConversion.aggregate.mockResolvedValue(
        minAgg(new Date('2025-06-01T00:00:00.000Z')),
      );

      expect(await service.earliestEventDay('portfolio-1')).toBe('2024-11-02');
    });

    it('ignores tables with no rows (null _min)', async () => {
      mockPrisma.transaction.aggregate.mockResolvedValue(minAgg(null));
      mockPrisma.cashflow.aggregate.mockResolvedValue(
        minAgg(new Date('2025-02-15T00:00:00.000Z')),
      );
      mockPrisma.fXConversion.aggregate.mockResolvedValue(minAgg(null));

      expect(await service.earliestEventDay('portfolio-1')).toBe('2025-02-15');
    });

    it('returns null when the portfolio has no events at all', async () => {
      mockPrisma.transaction.aggregate.mockResolvedValue(minAgg(null));
      mockPrisma.cashflow.aggregate.mockResolvedValue(minAgg(null));
      mockPrisma.fXConversion.aggregate.mockResolvedValue(minAgg(null));

      expect(await service.earliestEventDay('portfolio-1')).toBeNull();
    });
  });

  describe('getBasketNavHistory (tag basket, not snapshot-stored)', () => {
    it('throws 404 when the tag is not the caller’s (ownership guard)', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue(null);
      await expect(
        service.getBasketNavHistory(
          'user-1',
          'portfolio-1',
          'foreign-tag',
          '2026-01-01',
          '2026-01-02',
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      // Never reaches the compute path.
      expect(mockPrisma.position.findMany).not.toHaveBeenCalled();
    });

    it('returns an empty (honest) series for a valid tag with no positions', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([]);
      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-02',
      );
      expect(res).toEqual([]);
    });

    it('values the tagged basket daily (nav = market value, pnl = value − cost)', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T10:00:00.000Z'),
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
        },
      ]);
      // Close 120 on 01-01; the resolver carries it forward to 01-02.
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(120),
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-02',
      );
      // nav = 10×120 = 1200; contrib (BUY cost) = 1000 → pnl 200 on both days.
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1200',
          pnl: '200',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1200',
          pnl: '200',
          openedExposureToDate: '1000',
        },
      ]);
      // The tagged-position filter is applied server-side.
      const [firstCall] = mockPrisma.position.findMany.mock.calls as [
        { where: unknown },
      ][];
      expect(firstCall[0].where).toEqual({
        portfolioId: 'portfolio-1',
        deletedAt: null,
        tags: { has: 'tag1' },
      });
    });

    it('maps a BUY then SELL (with fees) to signed contributions — fee drag + realised pnl', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T10:00:00.000Z'),
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(5),
          amount: D(0),
        },
        {
          positionId: 'p1',
          type: 'SELL',
          date: new Date('2026-01-03T10:00:00.000Z'),
          createdAt: new Date('2026-01-03T10:00:00.000Z'),
          quantity: D(10),
          price: D(120),
          fees: D(5),
          amount: D(0),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(100),
        },
        {
          ticker: 'AAA',
          date: new Date('2026-01-02T00:00:00.000Z'),
          close: D(120),
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-03',
      );
      // BUY contrib = cost+fees = 1005; SELL contrib = −(proceeds−fees) = −1195.
      //  01-01: nav 1000, pnl 1000−1005 = −5 (fee drag, NOT fabricated 0).
      //  01-02: nav 1200, pnl 1200−1005 = 195.
      //  01-03: sold out → nav 0, contrib 1005−1195 = −190 → pnl 190
      //         (= realised proceeds−cost net of both legs' fees).
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1000',
          pnl: '-5',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1200',
          pnl: '195',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-03',
          nav: '0',
          pnl: '190',
          openedExposureToDate: '1000',
        },
      ]);
    });

    it('includes a journaled DIVIDEND as basket income (total return), nav untouched', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T10:00:00.000Z'),
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
        },
        {
          positionId: 'p1',
          type: 'DIVIDEND',
          date: new Date('2026-01-02T10:00:00.000Z'),
          createdAt: new Date('2026-01-02T10:00:00.000Z'),
          quantity: null,
          price: null,
          fees: D(0),
          amount: D(50),
        },
      ]);
      // Flat close 100, carried forward → all pnl movement is the dividend.
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(100),
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-03',
      );
      // nav = 10×100 = 1000 every day (a dividend pays OUT of the basket → never
      // changes gross exposure). pnl: 01-01 0 (cost 1000, value 1000); +50 on
      // the dividend day; held thereafter. The chained step on 01-02 is
      // 1 + 50/1000 = +5% = the TOTAL (price+income) return.
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1000',
          pnl: '0',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1000',
          pnl: '50',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-03',
          nav: '1000',
          pnl: '50',
          openedExposureToDate: '1000',
        },
      ]);
    });

    it('treats an OTHERS transaction as income too (same internal-gain rule as DIVIDEND)', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T10:00:00.000Z'),
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
        },
        {
          positionId: 'p1',
          type: 'OTHERS',
          date: new Date('2026-01-02T10:00:00.000Z'),
          createdAt: new Date('2026-01-02T10:00:00.000Z'),
          quantity: null,
          price: null,
          fees: D(0),
          amount: D(50),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(100),
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-03',
      );
      // Identical to the DIVIDEND case — both are +amount internal gain.
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1000',
          pnl: '0',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1000',
          pnl: '50',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-03',
          nav: '1000',
          pnl: '50',
          openedExposureToDate: '1000',
        },
      ]);
    });

    it('treats a DIVIDEND carrying (malformed) quantity+price as income only — no POSQTY/CONTRIB leak', async () => {
      mockPrisma.tag.findFirst.mockResolvedValue({ id: 'tag1' });
      mockPrisma.position.findMany.mockResolvedValue([
        {
          id: 'p1',
          ticker: 'AAA',
          canonicalSymbol: 'AAA',
          cryptoAssetId: null,
          assetType: 'STOCK',
          currency: 'USD',
        },
      ]);
      mockPrisma.transaction.findMany.mockResolvedValue([
        {
          positionId: 'p1',
          type: 'BUY',
          date: new Date('2026-01-01T10:00:00.000Z'),
          createdAt: new Date('2026-01-01T10:00:00.000Z'),
          quantity: D(10),
          price: D(100),
          fees: D(0),
          amount: D(0),
        },
        // A DIVIDEND that ALSO carries quantity+price (malformed input). The
        // type branch routes it to INCOME (the `continue` guard) before the
        // BUY/SELL block — so it produces +amount income, and the phantom
        // quantity/price never become a POSQTY/CONTRIB. The load-bearing
        // assertion is `pnl:50` (remove the income branch and the DIVIDEND
        // falls through the next `!BUY && !SELL → continue` guard, yielding NO
        // income → pnl stays 0); `nav:1000` additionally confirms the phantom
        // 5 shares were not mis-routed into the running quantity.
        {
          positionId: 'p1',
          type: 'DIVIDEND',
          date: new Date('2026-01-02T10:00:00.000Z'),
          createdAt: new Date('2026-01-02T10:00:00.000Z'),
          quantity: D(5),
          price: D(20),
          fees: D(0),
          amount: D(50),
        },
      ]);
      mockPrisma.stockPriceHistory.findMany.mockResolvedValue([
        {
          ticker: 'AAA',
          date: new Date('2026-01-01T00:00:00.000Z'),
          close: D(100),
        },
      ]);

      const res = await service.getBasketNavHistory(
        'user-1',
        'portfolio-1',
        'tag1',
        '2026-01-01',
        '2026-01-02',
      );
      // Had the dividend leaked into POSQTY, nav would be 15×100 = 1500 and the
      // contribution would shift; income-only keeps nav 1000 and adds +50 to pnl.
      expect(res).toEqual([
        {
          date: '2026-01-01',
          nav: '1000',
          pnl: '0',
          openedExposureToDate: '1000',
        },
        {
          date: '2026-01-02',
          nav: '1000',
          pnl: '50',
          openedExposureToDate: '1000',
        },
      ]);
    });
  });
});
