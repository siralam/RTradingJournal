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
    findUnique: jest.fn(),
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
    mockPrisma.backfillState.findUnique.mockResolvedValue(null);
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

  // ADR-29 amendment — a tick DRAINS the eligible queue in bounded batches
  // instead of claiming a single batch. A lone 25-key batch fell days behind
  // once the tracked-key count outgrew it (~80 keys needing a daily re-claim
  // vs ~3 stock-eligible ticks/day); the drain restores "the 00:02 tick lands
  // yesterday's close for EVERY settled key".
  describe('per-tick queue drain', () => {
    const fxRow = (key: string) => ({
      assetClass: BackfillAssetClass.FX,
      key,
      earliestFilled: null,
      latestFilled: null,
    });
    const okResult = {
      earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
      latestFilled: new Date('2024-01-01T00:00:00.000Z'),
      exhausted: false,
    };

    it('keeps claiming batches until a short batch signals the queue is drained', async () => {
      const fullBatch = Array.from({ length: 25 }, (_, i) => fxRow(`K${i}`));
      mockPrisma.backfillState.findMany
        .mockResolvedValueOnce(fullBatch)
        .mockResolvedValueOnce([fxRow('LAST')]);
      mockFxBackfiller.backfillKey.mockResolvedValue(okResult);

      await service.tick();

      expect(mockPrisma.backfillState.findMany).toHaveBeenCalledTimes(2);
      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledTimes(26);
    });

    it('claims each row at most once per tick (updatedAt < tickStart on every batch)', async () => {
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [{ where: { updatedAt?: { lt?: Date } } }]
      >;
      // A hard-failing key goes back to PENDING with a fresh updatedAt — the
      // tick-start cutoff stops it from retry-looping the drain.
      expect(calls[0][0].where.updatedAt?.lt).toBeInstanceOf(Date);
    });

    it('stops at the batch cap rather than looping forever on a perpetually-full queue', async () => {
      const fullBatch = Array.from({ length: 25 }, (_, i) => fxRow(`K${i}`));
      mockPrisma.backfillState.findMany.mockResolvedValue(fullBatch);
      mockFxBackfiller.backfillKey.mockResolvedValue(okResult);

      await service.tick();

      expect(mockPrisma.backfillState.findMany).toHaveBeenCalledTimes(40);
    });

    it('a hard-failing key is processed exactly once per tick — the @updatedAt bump excludes it from later rounds', async () => {
      // Stateful fake honoring the claim's updatedAt cutoff, oldest-first
      // order, and `take` — plus Prisma's @updatedAt bump on update(). This
      // proves the drain terminates via the once-per-tick filter (NOT the
      // cap) even when every key fails straight back to PENDING.
      interface FakeRow {
        assetClass: BackfillAssetClass;
        key: string;
        status: BackfillStatus;
        earliestFilled: null;
        latestFilled: null;
        updatedAt: Date;
      }
      const past = Date.now() - 60_000;
      const table: FakeRow[] = Array.from({ length: 26 }, (_, i) => ({
        assetClass: BackfillAssetClass.FX,
        key: `K${i}`,
        status: BackfillStatus.PENDING,
        earliestFilled: null,
        latestFilled: null,
        updatedAt: new Date(past + i),
      }));
      mockPrisma.backfillState.findMany.mockImplementation(
        (args: { where: { updatedAt: { lt: Date } }; take: number }) =>
          Promise.resolve(
            table
              .filter((r) => r.updatedAt < args.where.updatedAt.lt)
              .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
              .slice(0, args.take),
          ),
      );
      mockPrisma.backfillState.update.mockImplementation(
        (args: { where: { assetClass_key: { key: string } } }) => {
          const row = table.find(
            (r) => r.key === args.where.assetClass_key.key,
          );
          if (row) row.updatedAt = new Date(); // simulate @updatedAt
          return Promise.resolve(row);
        },
      );
      mockFxBackfiller.backfillKey.mockRejectedValue(
        new Error('provider down'),
      );

      await service.tick();

      // 26 keys, all failing back to PENDING: round 1 claims 25, round 2
      // claims only the last untouched key (the 25 re-PENDING'd rows are
      // excluded by their bumped updatedAt) and the short batch ends the
      // drain. Each key fetched exactly once.
      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledTimes(26);
      expect(mockPrisma.backfillState.findMany).toHaveBeenCalledTimes(2);
    });

    it('bails out (no cap spin) when a claimed batch has no registered backfiller', async () => {
      const orphan = {
        assetClass: 'BONDS' as BackfillAssetClass, // not a registered class
        key: 'X',
        earliestFilled: null,
        latestFilled: null,
      };
      mockPrisma.backfillState.findMany.mockResolvedValue(
        Array.from({ length: 25 }, () => orphan),
      );

      await service.tick();

      // One claim, zero processing, immediate bail — not 40 cap rounds.
      expect(mockPrisma.backfillState.findMany).toHaveBeenCalledTimes(1);
      expect(mockFxBackfiller.backfillKey).not.toHaveBeenCalled();
    });
  });

  // ADR-29 — forward daily-append. A settled (DONE / EXHAUSTED) key is
  // re-claimed once its newest stored day falls behind yesterday, so the daily
  // close keeps landing instead of freezing at the first full backfill.
  describe('forward daily-append re-claim (ADR-29)', () => {
    afterEach(() => jest.useRealTimers());

    it('adds a settled-key re-claim branch (status DONE/EXHAUSTED, latestFilled < yesterday, ≤ once/UTC-day)', async () => {
      // 2024-01-03 02:00 UTC — Wednesday, NYSE closed (STOCK not gated).
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [
          {
            where: {
              OR: Array<{
                status?: unknown;
                latestFilled?: { lt: Date };
                updatedAt?: { lt: Date };
              }>;
            };
          },
        ]
      >;
      const forward = calls[0][0].where.OR[2];
      expect(forward.status).toEqual({
        in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED],
      });
      // Behind = newest stored day strictly older than yesterday (UTC midnight).
      expect(forward.latestFilled?.lt).toEqual(new Date(Date.UTC(2024, 0, 2)));
      // Re-checked at most once per UTC day (weekend / holiday / delisted keys
      // that yield no new bars must not be re-fetched every tick).
      expect(forward.updatedAt?.lt).toEqual(new Date(Date.UTC(2024, 0, 3)));
    });

    it('re-processes a settled EXHAUSTED key so latestFilled advances (the freeze fix)', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });
      mockStockBackfiller.discoverKeys.mockResolvedValue([]);
      const earliest = new Date('2015-01-05T00:00:00.000Z');
      // A benchmark whose latestFilled froze ~3 weeks back under the old claim
      // query (the SPMO +8.92% repro): EXHAUSTED, never re-touched.
      mockPrisma.backfillState.findMany.mockResolvedValue([
        {
          assetClass: BackfillAssetClass.STOCK,
          key: 'SPMO',
          status: BackfillStatus.EXHAUSTED,
          earliestFilled: earliest,
          latestFilled: new Date('2023-12-15T00:00:00.000Z'),
        },
      ]);
      mockStockBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2023-12-01T00:00:00.000Z'),
        latestFilled: new Date('2024-01-02T00:00:00.000Z'),
        exhausted: true,
      });

      await service.tick();

      // Resume slice fetched from the persisted watermark…
      expect(mockStockBackfiller.backfillKey).toHaveBeenCalledWith('SPMO', {
        earliestFilled: earliest,
        latestFilled: new Date('2023-12-15T00:00:00.000Z'),
      });
      // …and the merged watermark advances latestFilled (earliest never narrows).
      expect(mockPrisma.backfillState.update).toHaveBeenLastCalledWith({
        where: { assetClass_key: { assetClass: 'STOCK', key: 'SPMO' } },
        data: {
          status: BackfillStatus.EXHAUSTED,
          earliestFilled: earliest,
          latestFilled: new Date('2024-01-02T00:00:00.000Z'),
          lastError: null,
        },
      });
    });
  });

  // §6.6 part 1 — prime-on-create. The orchestrator's `primeKey` is the
  // public entry point a domain create path calls to short-circuit the 6 h
  // tick + STOCK off-hours gate for a freshly-introduced key.
  describe('primeKey (§6.6 part 1)', () => {
    // Resolve `void this.dispatchPrime(...)` fire-and-forget promises so
    // assertions on the downstream calls are deterministic.
    const flushMicrotasks = () =>
      new Promise<void>((resolve) => setImmediate(resolve));

    it('enqueues a brand-new key and dispatches it (bypasses the off-hours gate)', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      const stockRow = {
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      };
      mockPrisma.backfillState.findUnique.mockResolvedValue(stockRow);
      mockStockBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: new Date('2026-05-22T00:00:00.000Z'),
        exhausted: false,
      });

      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA');

      // Enqueue happens synchronously, idempotently.
      expect(result.enqueued).toBe(true);
      expect(result.warmedSync).toBe(false);
      expect(mockPrisma.backfillState.createMany).toHaveBeenCalledWith({
        data: [
          {
            assetClass: BackfillAssetClass.STOCK,
            key: 'TSLA',
            status: BackfillStatus.PENDING,
          },
        ],
        skipDuplicates: true,
      });

      // Dispatch is fire-and-forget; let microtasks settle.
      await flushMicrotasks();

      // The dispatch path NEVER calls the `processBatch` claim query
      // (which is where the off-hours gate lives). It directly fetches
      // the row by PK and invokes the backfiller — so a STOCK key primed
      // during US market hours is still fetched.
      expect(mockPrisma.backfillState.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.backfillState.findUnique).toHaveBeenCalledWith({
        where: { assetClass_key: { assetClass: 'STOCK', key: 'TSLA' } },
      });
      expect(mockStockBackfiller.backfillKey).toHaveBeenCalledWith('TSLA', {
        earliestFilled: null,
        latestFilled: null,
      });
    });

    it('does not dispatch when the key is already tracked (count = 0)', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 0 });

      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA');

      expect(result.enqueued).toBe(false);
      expect(result.warmedSync).toBe(false);
      // No findUnique, no backfillKey — the regular tick owns it from here.
      expect(mockPrisma.backfillState.findUnique).not.toHaveBeenCalled();
      expect(mockStockBackfiller.backfillKey).not.toHaveBeenCalled();
    });

    it('routes CRYPTO/FX to the correct backfiller', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.FX,
        key: 'HKD',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: null,
        latestFilled: null,
        exhausted: false,
      });

      await service.primeKey(BackfillAssetClass.FX, 'HKD');
      await flushMicrotasks();

      expect(mockFxBackfiller.backfillKey).toHaveBeenCalled();
      expect(mockStockBackfiller.backfillKey).not.toHaveBeenCalled();
      expect(mockCryptoBackfiller.backfillKey).not.toHaveBeenCalled();
    });

    it('dispatch errors are swallowed (fire-and-forget) — primeKey resolves cleanly', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      mockStockBackfiller.backfillKey.mockRejectedValue(new Error('Yahoo 503'));

      // primeKey itself MUST resolve cleanly even when the dispatched
      // fetch rejects — the failure is handled by processKey's existing
      // error path (status → PENDING + lastError) and additionally by the
      // outer try/catch in dispatchPrime so an unhandled rejection cannot
      // leak into the event loop.
      await expect(
        service.primeKey(BackfillAssetClass.STOCK, 'TSLA'),
      ).resolves.toEqual({ enqueued: true, warmedSync: false });
      await flushMicrotasks();
      // processKey caught the error and reset the row to PENDING.
      const updateCalls = mockPrisma.backfillState.update.mock.calls as Array<
        [{ data: { status: BackfillStatus } }]
      >;
      const lastUpdate = updateCalls[updateCalls.length - 1][0];
      expect(lastUpdate.data.status).toBe(BackfillStatus.PENDING);
    });

    it("dispatchPrime catches even when processKey's own error-path update also throws", async () => {
      // Defence in depth: processKey catches the backfiller throw and
      // attempts a status-reset update. If THAT update also rejects (DB
      // connection lost mid-recovery), `processKey` itself would throw —
      // and only `dispatchPrime`'s outer try/catch keeps the unhandled
      // rejection from leaking into the event loop. This pins that outer
      // catch as the real safety net the §6.6 invariant relies on.
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      mockStockBackfiller.backfillKey.mockRejectedValue(new Error('Yahoo 503'));
      // First update (set IN_PROGRESS) succeeds; second update (the
      // catch-path PENDING reset) rejects.
      mockPrisma.backfillState.update
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('DB connection lost'));

      await expect(
        service.primeKey(BackfillAssetClass.STOCK, 'TSLA'),
      ).resolves.toEqual({ enqueued: true, warmedSync: false });
      await flushMicrotasks();
      // No unhandled rejection thrown; both update attempts happened.
      expect(mockPrisma.backfillState.update).toHaveBeenCalledTimes(2);
    });
  });

  // §6.6 part 3 / 5c — best-effort synchronous warm-up. The caller passes
  // `syncTimeoutMs` to await the dispatched fetch for a bounded window so
  // the equity curve renders immediately on a healthy provider; a slow
  // provider falls back to the existing async-in-background path without
  // ever extending the caller's latency beyond the budget.
  describe('primeKey — sync warm-up (§6.6 part 3)', () => {
    it('warmedSync=true when the dispatch resolves before the timeout', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      // Resolve immediately — dispatch finishes on the next microtask.
      mockStockBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: new Date('2026-05-22T00:00:00.000Z'),
        exhausted: false,
      });

      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA', {
        syncTimeoutMs: 1000,
      });

      expect(result).toEqual({ enqueued: true, warmedSync: true });
      // Dispatch completed in-band: the final DONE update already landed.
      const updateCalls = mockPrisma.backfillState.update.mock.calls as Array<
        [{ data: { status: BackfillStatus } }]
      >;
      const lastUpdate = updateCalls[updateCalls.length - 1][0];
      expect(lastUpdate.data.status).toBe(BackfillStatus.DONE);
    });

    it('warmedSync=false when the dispatch outlasts the timeout — returns inside the budget without throwing', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      // Never resolves — the timeout MUST win.
      let resolveDispatch: (() => void) | undefined;
      mockStockBackfiller.backfillKey.mockReturnValue(
        new Promise((resolve) => {
          resolveDispatch = () =>
            resolve({
              earliestFilled: null,
              latestFilled: null,
              exhausted: false,
            });
        }),
      );

      const t0 = Date.now();
      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA', {
        syncTimeoutMs: 25,
      });
      const elapsed = Date.now() - t0;

      expect(result.enqueued).toBe(true);
      expect(result.warmedSync).toBe(false);
      // The await must return inside the budget (allow a small scheduler
      // slack). Hard upper bound: 10x the budget catches a runaway wait
      // without being flaky on a slow CI runner.
      expect(elapsed).toBeLessThan(250);

      // Resolve the lingering background dispatch so jest does not see
      // open handles — and confirm the dispatch keeps running after the
      // race ends (no unhandled rejection thrown by either side).
      resolveDispatch?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
    });

    it('idempotent-skip path returns immediately even with a large syncTimeoutMs', async () => {
      // Already-tracked key (createMany count = 0). primeKey must
      // short-circuit BEFORE entering the race — passing an absurdly
      // large warm-up budget must not block the caller; the regular tick
      // owns the in-flight backfill from here.
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 0 });

      const t0 = Date.now();
      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA', {
        syncTimeoutMs: 10_000,
      });
      const elapsed = Date.now() - t0;

      expect(result).toEqual({ enqueued: false, warmedSync: false });
      // 250 ms is the same generous slack used elsewhere — catches a real
      // hang without flaking on a slow CI runner.
      expect(elapsed).toBeLessThan(250);
      expect(mockStockBackfiller.backfillKey).not.toHaveBeenCalled();
    });

    it('non-finite syncTimeoutMs (NaN / +Infinity) is treated as warm-up disabled', async () => {
      // Defensive guard against accidental NaN propagation from a future
      // caller doing `Number(env.PRIME_SYNC_TIMEOUT_MS)` on an unset env
      // var. `setTimeout(NaN)` in Node coerces to 1 ms and would silently
      // skip the warm-up; the explicit guard makes the boundary
      // documented and tested. Behaviour MUST match `syncTimeoutMs: 0`.
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      let resolveDispatch: (() => void) | undefined;
      mockStockBackfiller.backfillKey.mockReturnValue(
        new Promise((resolve) => {
          resolveDispatch = () =>
            resolve({
              earliestFilled: null,
              latestFilled: null,
              exhausted: false,
            });
        }),
      );

      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA', {
        syncTimeoutMs: Number.NaN,
      });

      expect(result).toEqual({ enqueued: true, warmedSync: false });
      resolveDispatch?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
    });

    it('omitted syncTimeoutMs keeps pure 5b fire-and-forget behaviour', async () => {
      mockPrisma.backfillState.createMany.mockResolvedValue({ count: 1 });
      mockPrisma.backfillState.findUnique.mockResolvedValue({
        assetClass: BackfillAssetClass.STOCK,
        key: 'TSLA',
        earliestFilled: null,
        latestFilled: null,
        status: BackfillStatus.PENDING,
        updatedAt: new Date(),
      });
      // Pending dispatch promise — without warm-up, primeKey must NOT
      // wait for it to settle before returning.
      let resolveDispatch: (() => void) | undefined;
      mockStockBackfiller.backfillKey.mockReturnValue(
        new Promise((resolve) => {
          resolveDispatch = () =>
            resolve({
              earliestFilled: null,
              latestFilled: null,
              exhausted: false,
            });
        }),
      );

      const result = await service.primeKey(BackfillAssetClass.STOCK, 'TSLA');

      expect(result).toEqual({ enqueued: true, warmedSync: false });
      // Background dispatch is still in flight; resolve it to keep jest
      // tidy.
      resolveDispatch?.();
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  });
});
