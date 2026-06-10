import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NavHistoryService } from './nav-history.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const D = (n: number | string) => new Prisma.Decimal(n);

const agg = (updatedAt: Date | null, count: number) => ({
  _max: { updatedAt },
  _count: count,
});

const mockPrisma = {
  transaction: { aggregate: jest.fn(), findMany: jest.fn() },
  cashflow: { aggregate: jest.fn(), findMany: jest.fn() },
  fXConversion: { aggregate: jest.fn(), findMany: jest.fn() },
  position: { aggregate: jest.fn(), findMany: jest.fn() },
  backfillState: { aggregate: jest.fn(), findMany: jest.fn() },
  corporateAction: { count: jest.fn(), findMany: jest.fn() },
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

const mockRedis = { get: jest.fn(), set: jest.fn() };

const nthGetKey = (i: number): string =>
  (mockRedis.get.mock.calls as [string][])[i][0];

describe('NavHistoryService', () => {
  let service: NavHistoryService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const t = new Date('2026-01-10T00:00:00Z');
    mockPrisma.transaction.aggregate.mockResolvedValue(agg(t, 3));
    mockPrisma.cashflow.aggregate.mockResolvedValue(agg(t, 1));
    mockPrisma.fXConversion.aggregate.mockResolvedValue(agg(null, 0));
    mockPrisma.position.aggregate.mockResolvedValue(agg(t, 2));
    mockPrisma.position.findMany.mockResolvedValue([]);
    mockPrisma.backfillState.aggregate.mockResolvedValue(agg(t, 1));
    mockPrisma.corporateAction.count.mockResolvedValue(0);
    mockPrisma.corporateAction.findMany.mockResolvedValue([]);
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
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue(undefined);

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        NavHistoryService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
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

  describe('cache key versioning', () => {
    it('serves a cache hit without recomputing', async () => {
      const cached = JSON.stringify([
        { date: '2026-01-01', nav: '1', pnl: '0' },
      ]);
      mockRedis.get.mockResolvedValue(cached);

      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-02',
      );

      expect(res).toEqual([{ date: '2026-01-01', nav: '1', pnl: '0' }]);
      // compute path never entered (the sweep loads positions; getBaseCurrency
      // does hit findUniqueOrThrow on every path, so it is not the proxy here).
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('recomputes and caches on a miss', async () => {
      const res = await service.getNavHistory(
        'pf1',
        '2026-01-01',
        '2026-01-02',
      );

      expect(mockPrisma.transaction.findMany).toHaveBeenCalled();
      expect(mockRedis.set).toHaveBeenCalledTimes(1);
      // empty portfolio → nav 0 each day, 2 days.
      expect(res).toEqual([
        { date: '2026-01-01', nav: '0', pnl: '0' },
        { date: '2026-01-02', nav: '0', pnl: '0' },
      ]);
    });

    it('a mutation (newer Transaction.updatedAt) shifts the cache key', async () => {
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyA = nthGetKey(0);

      mockPrisma.transaction.aggregate.mockResolvedValue(
        agg(new Date('2026-01-11T00:00:00Z'), 4), // backdated edit + 1 row
      );
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyB = nthGetKey(1);

      expect(keyB).not.toEqual(keyA);
    });

    it('a late split (corporate_actions count) shifts the cache key (fact version)', async () => {
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyA = nthGetKey(0);

      mockPrisma.corporateAction.count.mockResolvedValue(1);
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyB = nthGetKey(1);

      expect(keyB).not.toEqual(keyA);
    });

    it('a backfill fill (newer backfill_state.updatedAt) shifts the cache key', async () => {
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyA = nthGetKey(0);

      mockPrisma.backfillState.aggregate.mockResolvedValue(
        agg(new Date('2026-01-12T00:00:00Z'), 2),
      );
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyB = nthGetKey(1);

      expect(keyB).not.toEqual(keyA);
    });

    it('a base-currency change shifts the cache key (ADR-32)', async () => {
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyA = nthGetKey(0);
      expect(keyA).toMatch(/^navhist:pf1:USD:/);

      // Only the base currency changes — data and versions are identical.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });
      await service.getNavHistory('pf1', '2026-01-01', '2026-01-02');
      const keyB = nthGetKey(1);

      expect(keyB).toMatch(/^navhist:pf1:HKD:/);
      expect(keyB).not.toEqual(keyA);
    });
  });

  it('end-to-end: a USD stock position values across the window', async () => {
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

  describe('getDailyPoints (NAV snapshot store, P3)', () => {
    const minAgg = (date: Date | null) => ({ _min: { date } });
    // Anchor the inception day; computeSeries hits this is the proxy for "a
    // recompute happened" (only the sweep loads `position.findMany`).
    const setEarliest = (iso: string | null) => {
      mockPrisma.transaction.aggregate.mockResolvedValue(
        minAgg(iso === null ? null : new Date(`${iso}T00:00:00.000Z`)),
      );
      mockPrisma.cashflow.aggregate.mockResolvedValue(minAgg(null));
      mockPrisma.fXConversion.aggregate.mockResolvedValue(minAgg(null));
    };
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
      // Stateful store mock: the final serve re-reads the table, so persisted
      // rows must become visible to the post-recompute findMany.
      const stored = [
        {
          date: new Date('2026-03-01T00:00:00.000Z'),
          nav: D(1100),
          pnl: D(100),
        },
      ];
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

  describe('getNavOnDate', () => {
    it('returns the day NAV and caches it under a version-keyed navday key', async () => {
      // Empty portfolio → a genuinely empty day is a real 0 (§6.3), not a gap.
      const nav = await service.getNavOnDate('pf1', '2026-01-01');

      expect(nav).not.toBeNull();
      expect(nav!.toString()).toBe('0');
      const setCall = mockRedis.set.mock.calls[0] as [string, string, number];
      // base currency (USD here) is part of the key — see ADR-32.
      expect(setCall[0]).toMatch(/^navday:pf1:USD:2026-01-01:/);
      expect(setCall[1]).toBe('0'); // serialized decimal, not the gap sentinel
    });

    it('returns null and caches the empty-string gap sentinel when the day is a §6.3 gap', async () => {
      // Held STOCK position but no price history → the day cannot be valued
      // → sweep omits it → null (never 0).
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
      const setCall = mockRedis.set.mock.calls[0] as [string, string, number];
      expect(setCall[1]).toBe(''); // gap sentinel, distinct from "0"
    });

    it('serves a cached decimal string without recomputing', async () => {
      mockRedis.get.mockResolvedValue('1234.5');

      const nav = await service.getNavOnDate('pf1', '2026-01-01');

      expect(nav!.toString()).toBe('1234.5');
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('serves a cached gap sentinel as null without recomputing', async () => {
      mockRedis.get.mockResolvedValue('');

      const nav = await service.getNavOnDate('pf1', '2026-01-01');

      expect(nav).toBeNull();
      expect(mockPrisma.transaction.findMany).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('includes the base currency in the navday key so a currency switch shifts it (ADR-32)', async () => {
      await service.getNavOnDate('pf1', '2026-01-01');
      const keyUsd = nthGetKey(0);

      // Same portfolio, same data/versions — only the base currency changes.
      mockPrisma.portfolio.findUniqueOrThrow.mockResolvedValue({
        currency: 'HKD',
      });
      await service.getNavOnDate('pf1', '2026-01-01');
      const keyHkd = nthGetKey(1);

      expect(keyUsd).toMatch(/^navday:pf1:USD:/);
      expect(keyHkd).toMatch(/^navday:pf1:HKD:/);
      expect(keyHkd).not.toEqual(keyUsd);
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
    const minAgg = (date: Date | null) => ({ _min: { date } });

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
});
