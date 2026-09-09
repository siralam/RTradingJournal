import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BackfillAssetClass, BackfillStatus } from '@prisma/client';
import { BackfillService, previousOrSameWeekdayUtc } from './backfill.service';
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
    count: jest.fn(),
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
    mockPrisma.backfillState.count.mockResolvedValue(0);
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

    it('the load-bearing 00:02 tick is outside the US window + close grace', async () => {
      // The US window closes 21:30 UTC and CLOSE_GRACE_MIN adds 2h, so STOCK
      // only becomes claimable at 23:30 UTC — 32 minutes before the 00:02 tick
      // that lands the prior session's close. Widening either would silently
      // gate the most important stock tick of the day, with no other symptom
      // than prices quietly going stale, so pin it here.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 4, 0, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [WhereArg]
      >;
      expect(calls[0][0].where.assetClass).toBeUndefined();
    });

    it('does not defer STOCK on a weekend (the market is closed, not open)', async () => {
      // Sunday 2024-01-07 18:02 UTC — inside the weekday time-of-day window but
      // on a non-trading day, so the weekend gate short-circuits and STOCK is
      // claimable. This is what makes all four Sunday ticks stock-eligible, and
      // is why the settled branch uses the most recent WEEKDAY rather than
      // yesterday — otherwise every US key would be re-fetched four times on a
      // day its market never opened.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 7, 18, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [WhereArg]
      >;
      expect(calls[0][0].where.assetClass).toBeUndefined();
    });
  });

  describe('stale-key alarm', () => {
    afterEach(() => jest.useRealTimers());

    const warnings = (): string[] =>
      (warnSpy.mock.calls as unknown[][])
        .map((c) => String(c[0]))
        .filter((m) => m.startsWith('Backfill staleness'));

    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
    });
    afterEach(() => warnSpy.mockRestore());

    /** Run one tick against a single settled FX key left at `latestFilled`. */
    const tickLeaving = async (latestFilled: Date | null) => {
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([
        {
          assetClass: BackfillAssetClass.FX,
          key: 'EUR',
          status: BackfillStatus.DONE,
          earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
          latestFilled,
        },
      ]);
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled,
        exhausted: false,
      });
      await service.tick();
    };

    it('warns when a key is STILL behind after the tick tried to advance it', async () => {
      // 2024-01-31; the key has not moved since 2024-01-01 → 30 days.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });

      await tickLeaving(new Date(Date.UTC(2024, 0, 1)));

      expect(warnings()).toHaveLength(1);
      expect(warnings()[0]).toContain('FX:EUR@2024-01-01');
      expect(warnings()[0]).toMatch(/1 key\(s\) still >\d+d behind/);
    });

    it('stays silent for a key that is behind but within the threshold', async () => {
      // Exactly 10 days behind — the boundary is `< cutoff`, so this is fine.
      // Pins the calibration: a long weekend or a holiday week must not warn.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });

      await tickLeaving(new Date(Date.UTC(2024, 0, 21)));

      expect(warnings()).toEqual([]);
    });

    it('warns one day past the threshold (boundary is exact)', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });

      await tickLeaving(new Date(Date.UTC(2024, 0, 20)));

      expect(warnings()).toHaveLength(1);
    });

    it('anchors the cutoff at UTC midnight, not the wall clock', async () => {
      // The same key must get the same verdict on the 00:02 and the 18:02 tick.
      // A `Date.now() - N days` cutoff would flip between them, since
      // `latestFilled` is a @db.Date pinned to UTC midnight.
      const eleven = new Date(Date.UTC(2024, 0, 20));

      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 0, 2)) });
      await tickLeaving(eleven);
      const atMidnight = warnings().length;

      warnSpy.mockClear();
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 18, 2)) });
      await tickLeaving(eleven);

      expect(warnings()).toHaveLength(atMidnight);
      expect(atMidnight).toBe(1);
    });

    it('reports a key the provider returned nothing for as "never"', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });

      await tickLeaving(null);

      expect(warnings()[0]).toContain('FX:EUR@never');
    });

    it('does NOT count a key whose run threw — that is already loud', async () => {
      // A failure logs an error and returns the key to PENDING, so it is
      // neither silent nor stuck; counting it here would double-report.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([
        {
          assetClass: BackfillAssetClass.FX,
          key: 'EUR',
          status: BackfillStatus.DONE,
          earliestFilled: null,
          latestFilled: new Date(Date.UTC(2024, 0, 1)),
        },
      ]);
      mockFxBackfiller.backfillKey.mockRejectedValue(new Error('provider 500'));

      await service.tick();

      expect(warnings()).toEqual([]);
    });

    it('bounds how many keys it names but keeps the count exact', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      const frozen = new Date(Date.UTC(2024, 0, 1));
      mockPrisma.backfillState.findMany.mockResolvedValueOnce(
        Array.from({ length: 24 }, (_, i) => ({
          assetClass: BackfillAssetClass.FX,
          key: `K${i}`,
          status: BackfillStatus.DONE,
          earliestFilled: null,
          latestFilled: frozen,
        })),
      );
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: null,
        latestFilled: frozen,
        exhausted: false,
      });

      await service.tick();

      const msg = warnings()[0];
      expect(msg).toMatch(/24 key\(s\) still >\d+d behind/);
      expect(msg).toContain('(+14 more)');
      // 10 named, not 24 — an incident must not flood the log ring.
      expect(msg.match(/FX:K\d+@/g)).toHaveLength(10);
    });

    it('surfaces settled keys with no provider data at all (never re-claimed)', async () => {
      // ADR-29 keeps these dead on purpose, so they can never appear in a
      // batch — they warn once at enqueue and are silent forever after. This
      // count is the only thing that keeps them visible; counting is not
      // re-claiming, so the omission is intact.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);
      mockPrisma.backfillState.count.mockResolvedValue(3);

      await service.tick();

      expect(warnings()[0]).toContain('3 settled key(s) have no provider data');
      expect(mockPrisma.backfillState.count).toHaveBeenCalledWith({
        where: {
          status: {
            in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED],
          },
          latestFilled: null,
        },
      });
    });

    it('still reports staleness when the tick itself failed', async () => {
      // A broken tick is exactly when the store goes quietly stale, so the
      // report must not share the tick's try/catch.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockRejectedValue(
        new Error('db is down'),
      );
      mockPrisma.backfillState.count.mockResolvedValue(2);

      await service.tick();

      expect(warnings()[0]).toContain('2 settled key(s) have no provider data');
    });

    it('keeps the keys earlier rounds found when a later round throws', async () => {
      // The half the previous test cannot see. If the accumulator were a return
      // value of processBatch, a mid-drain failure would discard everything the
      // completed rounds already learned and the operator would get a line with
      // no names on it.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      const frozen = new Date(Date.UTC(2024, 0, 1));
      mockPrisma.backfillState.findMany
        .mockResolvedValueOnce(
          Array.from({ length: 25 }, (_, i) => ({
            assetClass: BackfillAssetClass.FX,
            key: `K${i}`,
            status: BackfillStatus.DONE,
            earliestFilled: null,
            latestFilled: frozen,
          })),
        )
        .mockRejectedValueOnce(new Error('db died mid-drain'));
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: null,
        latestFilled: frozen,
        exhausted: false,
      });

      await service.tick();

      expect(warnings()[0]).toMatch(/25 key\(s\) still >\d+d behind/);
      expect(warnings()[0]).toContain('FX:K0@2024-01-01');
    });

    it('a failing report never breaks the tick', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);
      mockPrisma.backfillState.count.mockRejectedValue(new Error('count blew'));

      await expect(service.tick()).resolves.toBeUndefined();
    });

    it('never latches isProcessing, even if the tick and the report both blow up', async () => {
      // `isProcessing` has no timeout: leaving it true kills every future tick
      // until the process restarts. A second tick must therefore still run.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });
      // The inner handlers are the ones that can realistically fail; make the
      // ERROR LOGGER itself throw, so the reset can only come from a finally
      // that sits outside every inner catch.
      const errSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {
          throw new Error('logger exploded');
        });
      // `ensureEnqueued` swallows discoverKeys errors itself, so fail the claim
      // instead — that reaches the tick's own catch, and thus the error logger.
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockRejectedValue(new Error('db down'));

      await expect(service.tick()).rejects.toThrow('logger exploded');
      errSpy.mockRestore();

      // The latch must be clear: a following tick still does real work.
      mockPrisma.backfillState.findMany.mockReset();
      mockPrisma.backfillState.findMany.mockResolvedValue([]);

      await service.tick();

      expect(mockPrisma.backfillState.findMany).toHaveBeenCalled();
    });

    it('says nothing when everything is healthy', async () => {
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 2)) });

      await tickLeaving(new Date(Date.UTC(2024, 0, 30)));

      expect(warnings()).toEqual([]);
    });
  });

  describe('previousOrSameWeekdayUtc', () => {
    const d = (y: number, m: number, day: number) =>
      new Date(Date.UTC(y, m, day));

    it('maps a weekend back to the preceding Friday', () => {
      expect(previousOrSameWeekdayUtc(d(2024, 0, 6))).toEqual(d(2024, 0, 5)); // Sat
      expect(previousOrSameWeekdayUtc(d(2024, 0, 7))).toEqual(d(2024, 0, 5)); // Sun
    });

    it('leaves a weekday unchanged', () => {
      for (let day = 1; day <= 5; day++) {
        // 2024-01-01 (Mon) … 2024-01-05 (Fri)
        expect(previousOrSameWeekdayUtc(d(2024, 0, day))).toEqual(
          d(2024, 0, day),
        );
      }
    });

    it('crosses a month boundary correctly', () => {
      // 2024-03-02 is a Saturday → 2024-03-01 (Friday).
      expect(previousOrSameWeekdayUtc(d(2024, 2, 2))).toEqual(d(2024, 2, 1));
      // 2024-09-01 is a Sunday → 2024-08-30 (Friday).
      expect(previousOrSameWeekdayUtc(d(2024, 8, 1))).toEqual(d(2024, 7, 30));
    });

    it('does not mutate its argument', () => {
      const input = d(2024, 0, 7);
      const before = input.getTime();
      previousOrSameWeekdayUtc(input);
      expect(input.getTime()).toBe(before);
    });
  });

  // ADR-29 amendment — a tick DRAINS the eligible queue in bounded batches
  // instead of claiming a single batch. A lone 25-key batch fell days behind
  // once the tracked-key count outgrew it (~80 keys needing a forward re-claim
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

    interface SettledBranch {
      status?: unknown;
      assetClass?: unknown;
      latestFilled?: { lt: Date };
      updatedAt?: { lt: Date };
    }

    /** The two settled-key branches (OR[2] = weekday markets, OR[3] = crypto). */
    const settledBranches = async (): Promise<
      [SettledBranch, SettledBranch]
    > => {
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      mockPrisma.backfillState.findMany.mockResolvedValue([]);
      await service.tick();
      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [{ where: { OR: SettledBranch[] } }]
      >;
      return [calls[0][0].where.OR[2], calls[0][0].where.OR[3]];
    };

    it('splits the settled re-claim by market cadence (weekday markets vs 24/7 crypto)', async () => {
      // 2024-01-03 02:00 UTC — Wednesday, NYSE closed (STOCK not gated).
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });

      const [weekday, crypto] = await settledBranches();

      expect(weekday.status).toEqual({
        in: [BackfillStatus.DONE, BackfillStatus.EXHAUSTED],
      });
      expect(weekday.assetClass).toEqual({
        not: BackfillAssetClass.CRYPTO,
      });
      // Mid-week, "most recent weekday" collapses to plain yesterday.
      expect(weekday.latestFilled?.lt).toEqual(new Date(Date.UTC(2024, 0, 2)));

      expect(crypto.assetClass).toBe(BackfillAssetClass.CRYPTO);
      expect(crypto.latestFilled?.lt).toEqual(new Date(Date.UTC(2024, 0, 2)));
    });

    it('re-claims a behind key on EVERY eligible tick, not once per UTC day', async () => {
      // The regression this fixes: one failed attempt used to cost 24h, and the
      // single daily attempt lands ~4h after the US close — inside the window
      // where the just-closed session's bar is not yet available. Neither
      // settled branch may carry an `updatedAt` bound of its own; the only
      // dedup left is the outer once-per-tick `updatedAt < tickStart`.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });

      const [weekday, crypto] = await settledBranches();

      expect(weekday.updatedAt).toBeUndefined();
      expect(crypto.updatedAt).toBeUndefined();

      const calls = mockPrisma.backfillState.findMany.mock.calls as Array<
        [{ where: { updatedAt?: { lt?: Date } } }]
      >;
      expect(calls[0][0].where.updatedAt?.lt).toBeInstanceOf(Date);
    });

    it('a SECOND tick in the same UTC day still fetches a behind key', async () => {
      // The regression itself, driven end-to-end rather than asserted on the
      // query object: the old `updatedAt < startOfTodayUtc` bound meant the
      // 00:0x attempt spent the day's only try, and 06:02/12:02 did nothing. A
      // shape assertion cannot see a same-day bound reintroduced by other means,
      // so this models a real table (@updatedAt bump included) and runs two
      // ticks a few hours apart on the SAME UTC day.
      const frozen = new Date(Date.UTC(2024, 0, 1));
      const table = [
        {
          assetClass: BackfillAssetClass.FX,
          key: 'EUR',
          status: BackfillStatus.DONE,
          earliestFilled: null,
          latestFilled: frozen,
          updatedAt: new Date(Date.UTC(2024, 0, 30, 23)),
        },
      ];
      mockFxBackfiller.discoverKeys.mockResolvedValue([]);
      // Evaluate the REAL `where` the service builds — outer AND plus the OR
      // branches — rather than hand-picking one field. That is what makes this
      // test able to fail: a same-day bound reintroduced anywhere in the query
      // is honoured here instead of being quietly ignored by the fake.
      type Row = (typeof table)[number];
      type DateBound = { lt?: Date } | undefined;
      type ClassBound = BackfillAssetClass | { not: BackfillAssetClass };
      type StatusBound = BackfillStatus | { in: BackfillStatus[] };
      interface Branch {
        status?: StatusBound;
        assetClass?: ClassBound;
        latestFilled?: DateBound;
        updatedAt?: DateBound;
      }
      interface Where extends Branch {
        OR?: Branch[];
      }

      const lt = (v: Date | null, b: DateBound) =>
        b?.lt === undefined ? true : v !== null && v < b.lt;
      const classOk = (v: BackfillAssetClass, b: ClassBound | undefined) =>
        b === undefined ? true : typeof b === 'string' ? v === b : v !== b.not;
      const statusOk = (v: BackfillStatus, b: StatusBound | undefined) =>
        b === undefined
          ? true
          : typeof b === 'string'
            ? v === b
            : b.in.includes(v);

      const matches = (r: Row, where: Where): boolean =>
        lt(r.updatedAt, where.updatedAt) &&
        classOk(r.assetClass, where.assetClass) &&
        (where.OR ?? []).some(
          (b) =>
            statusOk(r.status, b.status) &&
            classOk(r.assetClass, b.assetClass) &&
            lt(r.latestFilled, b.latestFilled) &&
            lt(r.updatedAt, b.updatedAt),
        );

      mockPrisma.backfillState.findMany.mockImplementation(
        (args: { where: Where }) =>
          Promise.resolve(table.filter((r) => matches(r, args.where))),
      );
      mockPrisma.backfillState.update.mockImplementation(() => {
        table[0].updatedAt = new Date(); // @updatedAt, i.e. "now" per fake timers
        return Promise.resolve(table[0]);
      });
      // The provider still has nothing new — the exact no-progress shape that
      // used to burn the day's single attempt.
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: null,
        latestFilled: frozen,
        exhausted: false,
      });

      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 0, 2)) });
      await service.tick();
      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledTimes(1);

      // Same UTC day, six hours later.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 31, 6, 2)) });
      await service.tick();
      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledTimes(2);
    });

    it('does not re-fetch a weekday market across the weekend (no session, nothing to get)', async () => {
      // Sunday 2024-01-07 02:00 UTC. A STOCK/FX key holding Friday's close is
      // up to date — re-fetching it on Sat/Sun/Mon is pure futile provider load
      // (and every futile run re-emits CLOSE_INGESTED, evicting ~14 days of NAV
      // snapshots). Crypto trades through the weekend, so it still uses
      // yesterday.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 7, 2)) });

      const [weekday, crypto] = await settledBranches();

      // Friday 2024-01-05, not Saturday 2024-01-06.
      expect(weekday.latestFilled?.lt).toEqual(new Date(Date.UTC(2024, 0, 5)));
      expect(crypto.latestFilled?.lt).toEqual(new Date(Date.UTC(2024, 0, 6)));
    });

    it('still re-claims a weekday key that is genuinely MISSING Friday', async () => {
      // Monday. The weekend rule must not hide a real gap: a key at Thursday is
      // missing Friday's close and stays eligible.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 8, 2)) });

      const [weekday] = await settledBranches();
      const cutoff = weekday.latestFilled?.lt as Date;

      expect(cutoff).toEqual(new Date(Date.UTC(2024, 0, 5))); // Friday
      // Thursday < Friday → claimed; Friday itself → not claimed.
      expect(new Date(Date.UTC(2024, 0, 4)) < cutoff).toBe(true);
      expect(new Date(Date.UTC(2024, 0, 5)) < cutoff).toBe(false);
    });

    it('never re-claims a settled key with a null latestFilled (ADR-29 omission)', async () => {
      // `lt` against NULL is UNKNOWN in SQL, so a symbol the provider has no
      // data for at all stays dead rather than burning a provider call forever.
      // Guarded because it is a property of the OPERATOR, easy to break by
      // "helpfully" switching to an OR-with-null.
      jest.useFakeTimers({ now: new Date(Date.UTC(2024, 0, 3, 2)) });

      const [weekday, crypto] = await settledBranches();

      expect(Object.keys(weekday.latestFilled ?? {})).toEqual(['lt']);
      expect(Object.keys(crypto.latestFilled ?? {})).toEqual(['lt']);
    });

    it('the settled branch drain terminates on a no-progress key (no cap spin)', async () => {
      // The failure mode Phase 1 could have introduced: settled keys that stay
      // behind after a successful-but-empty run. Without the once-per-tick
      // guard this re-claims the same rows to the 40-round cap. Note the
      // backfiller RESOLVES with the unchanged watermark — the real
      // no-progress shape, not a throw (which the PENDING test already covers).
      interface FakeRow {
        assetClass: BackfillAssetClass;
        key: string;
        status: BackfillStatus;
        earliestFilled: Date;
        latestFilled: Date;
        updatedAt: Date;
      }
      const frozen = new Date('2023-12-15T00:00:00.000Z');
      const past = Date.now() - 60_000;
      const table: FakeRow[] = Array.from({ length: 30 }, (_, i) => ({
        assetClass: BackfillAssetClass.FX,
        key: `K${i}`,
        status: BackfillStatus.DONE,
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: frozen,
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
      // Successful run, watermark unchanged — the key is still behind.
      mockFxBackfiller.backfillKey.mockResolvedValue({
        earliestFilled: new Date('2000-01-03T00:00:00.000Z'),
        latestFilled: frozen,
        exhausted: false,
      });

      await service.tick();

      // 30 keys: round 1 claims 25, round 2 claims the remaining 5 (a short
      // batch ends the drain). Each key fetched exactly once — not 40 rounds.
      expect(mockFxBackfiller.backfillKey).toHaveBeenCalledTimes(30);
      expect(mockPrisma.backfillState.findMany).toHaveBeenCalledTimes(2);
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
