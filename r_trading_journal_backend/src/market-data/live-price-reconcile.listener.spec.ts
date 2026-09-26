import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { LivePriceReconcileListener } from './live-price-reconcile.listener';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { liveTradingDayUtc } from './market-hours';

const mockPrisma = {
  $queryRaw: jest.fn(),
};
const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
};

// USD market hours (market-hours.ts): open 13:00 UTC, close 21:30 + 2h grace.
const SUNDAY_CLOSED = new Date('2026-06-07T12:00:00.000Z'); // weekend → closed
const TUE_OFF_HOURS = new Date('2026-06-09T02:00:00.000Z'); // 02:00 UTC → closed
const MON_SESSION = new Date('2026-06-08T15:00:00.000Z'); // 15:00 UTC → open

function row(
  day: string,
  close: string,
): { date: Date; close: Prisma.Decimal } {
  return {
    date: new Date(`${day}T00:00:00.000Z`),
    close: new Prisma.Decimal(close),
  };
}

// A stale intraday live snapshot: SPMO frozen mid-session on Fri 06-05.
const staleLive = JSON.stringify({
  ticker: 'SPMO',
  assetType: 'STOCK',
  price: 146.78,
  open: 150.19,
  high: 150.19,
  low: 145.81,
  previousClose: 152.83,
  change: -6.05,
  changePercent: -3.9586,
  updatedAt: '2026-06-05T17:41:03.988Z',
});

describe('LivePriceReconcileListener', () => {
  let listener: LivePriceReconcileListener;

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        LivePriceReconcileListener,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
      ],
    }).compile();
    listener = moduleRef.get(LivePriceReconcileListener);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const parseSet = (): Record<string, unknown> => {
    const calls = mockRedis.set.mock.calls as Array<[string, string, number?]>;
    return JSON.parse(calls[0][1]) as Record<string, unknown>;
  };

  it('market open → no-op (live refresh owns the intraday price)', async () => {
    jest.setSystemTime(MON_SESSION);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.get).not.toHaveBeenCalled();
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('no existing live key → no-op (never materialise an unheld ticker)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(null);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('heals a stale intraday price to the settled close + recomputed change', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(staleLive);
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-05', '144.28'),
      row('2026-06-04', '152.83'),
    ]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).toHaveBeenCalledTimes(1);
    const healed = parseSet();
    expect(healed.price).toBe(144.28);
    expect(healed.previousClose).toBe(152.83);
    expect(healed.change).toBeCloseTo(-8.55, 6);
    expect(healed.changePercent).toBeCloseTo((-8.55 / 152.83) * 100, 6);
    // Intraday-only stats are dropped, not carried stale.
    expect(healed.open).toBeNull();
    expect(healed.high).toBeNull();
    expect(healed.low).toBeNull();
    // updatedAt anchored to the settled-close day, not the heal time.
    expect(healed.updatedAt).toBe('2026-06-05T00:00:00.000Z');
    // The healed value is this listing's own settled close, so the record
    // says so — even when it replaced a record from before the field existed.
    expect(healed.listing).toBe('SPMO');
  });

  it('anchors the healed providerAsOf to the settled-close day, not the heal time', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(staleLive);
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-05', '144.28'),
      row('2026-06-04', '152.83'),
    ]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    const healed = parseSet();
    // The healed value IS the settled close for 2026-06-05, so that is its
    // vintage. Stamping the heal time instead would point the
    // provisional-close writer (ADR-76) at today and invite a bar for a
    // session this price never belonged to; anchoring keeps that writer a
    // no-op, because the settled row for this day already exists.
    expect(healed.providerAsOf).toBe('2026-06-05T00:00:00.000Z');
    expect(healed.providerAsOf).toBe(healed.updatedAt);
    // What actually matters is not the literal string but that it round-trips:
    // the healed vintage must resolve back to the day it came from. Asserted
    // through the shared function, and for a WRAPPING venue too, where the
    // property is least obvious.
    const vintage = new Date(healed.providerAsOf as string);
    expect(liveTradingDayUtc(vintage, 'SPMO', 'USD')).toBe('2026-06-05');
    expect(liveTradingDayUtc(vintage, 'BHP.AX', 'AUD')).toBe('2026-06-05');
  });

  it('reads the trading day from providerAsOf, not updatedAt, when the two disagree', async () => {
    // The discriminating case for the vintage migration. The cached record
    // says: fetched Thu 06-04, but the PRICE was printed Mon 06-08. Settled
    // history only reaches Fri 06-05.
    //   - on `providerAsOf` (06-08) the live price is NEWER than the settled
    //     close → no-regress must block the heal.
    //   - on `updatedAt`   (06-04) it looks OLDER → the heal would fire and
    //     roll a Monday price back to Friday's close.
    // So this fails loudly if the guard ever reverts to the fetch time.
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(
      JSON.stringify({
        ticker: 'SPMO',
        assetType: 'STOCK',
        price: 160.0,
        updatedAt: '2026-06-04T17:41:03.988Z',
        providerAsOf: '2026-06-08T20:00:00.000Z',
      }),
    );
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-05', '144.28'),
      row('2026-06-04', '152.83'),
    ]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('falls back to updatedAt for a legacy record written before providerAsOf existed', async () => {
    // Records already in Redis on deploy day carry no `providerAsOf` at all.
    // The 7-day TTL is re-applied on every write and the refresh queue skips
    // closed markets, so such a record can outlive the deploy by the full TTL
    // (a multi-day holiday, or a ticker whose position was deleted). It must
    // still reconcile on the weaker fact rather than being silently skipped.
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(staleLive); // no providerAsOf key
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-05', '144.28'),
      row('2026-06-04', '152.83'),
    ]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).toHaveBeenCalledTimes(1);
    const healed = parseSet();
    expect(healed.price).toBe(144.28);
    // Discriminating half: the healed record must come back OUT carrying a
    // vintage even though the input had none. Asserting only the heal itself
    // would pass against the pre-change code, which wrote no such field.
    expect(healed.providerAsOf).toBe('2026-06-05T00:00:00.000Z');
  });

  it('no-regress is wrap-aware: a pre-midnight ASX snapshot is NOT rolled back to the prior session (former TODO P4)', async () => {
    // ASX window wraps UTC midnight (22:00–07:00). A live price stamped Mon
    // 06-08 23:45 UTC was captured mid-session of TUESDAY's (06-09) trading
    // day, but its raw UTC calendar day is still Monday. With Monday's settled
    // bar already ingested, a raw-UTC-day comparison (06-08 >= 06-08) would
    // heal — rolling the fresh Tuesday intraday price back to Monday's close.
    // The wrap-aware trading day (06-09 > 06-08) must suppress the heal.
    jest.setSystemTime(new Date('2026-06-09T10:00:00.000Z')); // Tue 10:00 UTC — ASX closed
    mockRedis.get.mockResolvedValue(
      JSON.stringify({
        ticker: 'BHP.AX',
        assetType: 'STOCK',
        price: 45.1,
        updatedAt: '2026-06-08T23:45:00.000Z', // Mon 23:45 UTC = Tue's ASX session
      }),
    );
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-08', '44.2'), // Monday's settled close
      row('2026-06-05', '44.0'),
    ]);

    await listener.onCloseIngested({
      ticker: 'BHP.AX',
      currency: 'AUD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('no-regress: never rolls a newer live day back to an older settled close', async () => {
    jest.setSystemTime(TUE_OFF_HOURS);
    // Live price already reflects Tue 06-09; latest settled close is only Mon.
    mockRedis.get.mockResolvedValue(
      JSON.stringify({
        ticker: 'SPMO',
        assetType: 'STOCK',
        price: 145.0,
        updatedAt: '2026-06-09T01:00:00.000Z',
      }),
    );
    mockPrisma.$queryRaw.mockResolvedValue([
      row('2026-06-08', '144.28'),
      row('2026-06-05', '152.83'),
    ]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('idempotent: already on the settled close → no write', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(
      JSON.stringify({
        ticker: 'SPMO',
        assetType: 'STOCK',
        price: 144.28,
        updatedAt: '2026-06-05T17:41:03.988Z',
      }),
    );
    mockPrisma.$queryRaw.mockResolvedValue([row('2026-06-05', '144.28')]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('single history row → change fields null (never fabricated 0)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(staleLive);
    mockPrisma.$queryRaw.mockResolvedValue([row('2026-06-05', '144.28')]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    const healed = parseSet();
    expect(healed.price).toBe(144.28);
    expect(healed.previousClose).toBeNull();
    expect(healed.change).toBeNull();
    expect(healed.changePercent).toBeNull();
  });

  it('no updatedAt → no heal (cannot verify no-regress, conservative default)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    // A snapshot of unknown vintage: the no-regress guard cannot run, so the
    // safe default is to leave it untouched rather than risk a backward roll.
    mockRedis.get.mockResolvedValue(
      JSON.stringify({ ticker: 'SPMO', assetType: 'STOCK', price: 999 }),
    );
    mockPrisma.$queryRaw.mockResolvedValue([row('2026-06-05', '144.28')]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('latestDay === liveDay boundary → heals (corrects the same-day intraday close)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    // Live snapshot taken Fri intraday; the settled close is the *same* Fri day.
    // Guard 2 is `<`, so equal days proceed (the settled close is authoritative).
    mockRedis.get.mockResolvedValue(staleLive); // updatedAt 2026-06-05T17:41Z
    mockPrisma.$queryRaw.mockResolvedValue([row('2026-06-05', '144.28')]);

    await listener.onCloseIngested({
      ticker: 'SPMO',
      currency: 'USD',
      earliestDay: '2026-06-01',
    });

    expect(mockRedis.set).toHaveBeenCalledTimes(1);
    const healed = parseSet();
    expect(healed.price).toBe(144.28);
    // Discriminating half: the healed record must come back OUT carrying a
    // vintage even though the input had none. Asserting only the heal itself
    // would pass against the pre-change code, which wrote no such field.
    expect(healed.providerAsOf).toBe('2026-06-05T00:00:00.000Z');
  });

  it('swallows a query failure (emitter does not await the handler)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue(staleLive);
    mockPrisma.$queryRaw.mockRejectedValue(new Error('db down'));

    await expect(
      listener.onCloseIngested({
        ticker: 'SPMO',
        currency: 'USD',
        earliestDay: '2026-06-01',
      }),
    ).resolves.toBeUndefined();
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it('swallows malformed cached JSON (emitter does not await the handler)', async () => {
    jest.setSystemTime(SUNDAY_CLOSED);
    mockRedis.get.mockResolvedValue('{ not valid json');

    await expect(
      listener.onCloseIngested({
        ticker: 'SPMO',
        currency: 'USD',
        earliestDay: '2026-06-01',
      }),
    ).resolves.toBeUndefined();
    expect(mockRedis.set).not.toHaveBeenCalled();
  });
});
