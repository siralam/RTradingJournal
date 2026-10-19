import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MailService } from '../mail/mail.service';
import type { StalePriceAlertParams } from '../mail/templates/stale-price-alert.template';
import { StalePriceAlarmService } from './stale-price-alarm.service';
import { StockRefreshService } from './stock-refresh.service';
import type {
  StockRefreshHeartbeat,
  TrackedStockListing,
} from './stock-refresh.service';

// Wed 2026-10-07. The US window (padded) opens 13:00 UTC; HK's closes 09:00
// + 2h grace = 11:00 UTC, so at 16:00 only US-session listings are checked.
const BOOT = new Date('2026-10-07T12:00:00Z');
const NOW = new Date('2026-10-07T16:00:00Z');
const minutesBefore = (d: Date, m: number) =>
  new Date(d.getTime() - m * 60_000).toISOString();

const AAPL: TrackedStockListing = {
  ticker: 'AAPL',
  canonicalSymbol: 'AAPL',
  currency: 'USD',
};
const MSFT: TrackedStockListing = {
  ticker: 'MSFT',
  canonicalSymbol: 'MSFT',
  currency: 'USD',
};
const TENCENT: TrackedStockListing = {
  ticker: '700',
  canonicalSymbol: '0700.HK',
  currency: 'HKD',
};

function priceRecord(listing: string, updatedAt: string): string {
  return JSON.stringify({
    ticker: listing,
    listing,
    assetType: 'STOCK',
    price: 10,
    open: null,
    high: null,
    low: null,
    volume: null,
    previousClose: null,
    change: null,
    changePercent: null,
    latestTradingDay: null,
    updatedAt,
    providerAsOf: '2026-10-07T15:20:00.000Z',
  });
}

describe('StalePriceAlarmService', () => {
  let service: StalePriceAlarmService;
  let store: Map<string, string>;
  let heartbeat: StockRefreshHeartbeat;
  let tracked: TrackedStockListing[];
  let adminEmails: string | undefined;

  const mockRedis = {
    isAvailable: true,
    mgetOrThrow: jest.fn((keys: string[]) =>
      Promise.resolve(keys.map((k) => store.get(k) ?? null)),
    ),
    setMany: jest.fn(
      (entries: { key: string; value: string }[]): Promise<void> => {
        for (const e of entries) store.set(e.key, e.value);
        return Promise.resolve();
      },
    ),
  };
  const mockMail = { sendStalePriceAlert: jest.fn() };
  const mockPrisma = { position: { findMany: jest.fn() } };
  const mockRefresh = {
    getHeartbeat: jest.fn(() => heartbeat),
    collectTrackedListings: jest.fn(() => Promise.resolve(tracked)),
  };

  const sentParams = (): StalePriceAlertParams =>
    (
      mockMail.sendStalePriceAlert.mock.calls as [
        string,
        StalePriceAlertParams,
      ][]
    )[0][1];

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      now: BOOT,
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    store = new Map();
    heartbeat = {
      lastCycleCompletedAt: new Date('2026-10-07T15:58:00Z'),
      tickStartedAt: null,
      queueLength: 0,
      cycleSize: 9,
      finnhubConfigured: true,
    };
    tracked = [AAPL, MSFT, TENCENT];
    adminEmails = 'owner@example.com, second@example.com';
    mockRedis.isAvailable = true;
    mockMail.sendStalePriceAlert.mockResolvedValue(true);
    mockPrisma.position.findMany.mockResolvedValue([
      { ticker: 'AAPL', canonicalSymbol: 'AAPL' },
      { ticker: 'AAPL', canonicalSymbol: null },
    ]);
    // Fresh by default.
    store.set('price:STOCK:AAPL', priceRecord('AAPL', minutesBefore(NOW, 2)));
    store.set('price:STOCK:MSFT', priceRecord('MSFT', minutesBefore(NOW, 2)));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StalePriceAlarmService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: RedisService, useValue: mockRedis },
        { provide: MailService, useValue: mockMail },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => adminEmails) },
        },
        { provide: StockRefreshService, useValue: mockRefresh },
      ],
    }).compile();
    service = module.get(StalePriceAlarmService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const makeStale = (listing: string, minutes = 34) =>
    store.set(
      `price:STOCK:${listing}`,
      priceRecord(listing, minutesBefore(NOW, minutes)),
    );

  it('sends nothing while every price is fresh', async () => {
    await service.check(NOW);
    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('emails every admin about a stale listing and remembers it', async () => {
    makeStale('AAPL');

    await service.check(NOW);

    expect(mockMail.sendStalePriceAlert).toHaveBeenCalledTimes(2);
    expect(
      mockMail.sendStalePriceAlert.mock.calls.map((c: unknown[]) => c[0]),
    ).toEqual(['owner@example.com', 'second@example.com']);
    const params = sentParams();
    expect(params.rows).toEqual([
      {
        listing: 'AAPL',
        exchange: 'US',
        provider: 'FINNHUB',
        status: 'ALERT',
        fetchedAt: minutesBefore(NOW, 34),
        ageMinutes: 34,
        providerAsOf: '2026-10-07T15:20:00.000Z',
        failure: null,
        openPositions: 2,
      },
    ]);
    expect(params.providers).toEqual([
      {
        provider: 'FINNHUB',
        checked: 2,
        stale: 1,
        longFailing: 0,
        providerDown: false,
      },
    ]);
    expect(params.refreshLoop.lastCycleCompletedAt).toBe(
      '2026-10-07T15:58:00.000Z',
    );
    expect(JSON.parse(store.get('price_stale_alert:STOCK:AAPL')!)).toEqual({
      alertedAt: NOW.toISOString(),
      runStartedAt: null,
    });
  });

  it('does not email the same listing again within 24 hours', async () => {
    makeStale('AAPL');
    await service.check(NOW);
    mockMail.sendStalePriceAlert.mockClear();

    await service.check(new Date(NOW.getTime() + 5 * 60_000));

    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('emails again for a NEW stale listing and lists the old one too', async () => {
    makeStale('AAPL');
    await service.check(NOW);
    mockMail.sendStalePriceAlert.mockClear();
    makeStale('MSFT');

    await service.check(NOW);

    expect(sentParams().rows.map((r) => [r.listing, r.status])).toEqual([
      ['MSFT', 'ALERT'],
      ['AAPL', 'COOLDOWN'],
    ]);
  });

  it('carries the failure record into the email and remembers the reported run', async () => {
    makeStale('AAPL');
    store.set(
      'price_health:STOCK:AAPL',
      JSON.stringify({
        firstFailedAt: '2026-10-07T15:20:00.000Z',
        lastFailedAt: '2026-10-07T15:59:00.000Z',
        failCount: 12,
        lastError: 'Finnhub HTTP 500',
        provider: 'FINNHUB',
      }),
    );

    await service.check(NOW);

    expect(sentParams().rows[0].failure).toEqual({
      firstFailedAt: '2026-10-07T15:20:00.000Z',
      lastFailedAt: '2026-10-07T15:59:00.000Z',
      failCount: 12,
      lastError: 'Finnhub HTTP 500',
    });
    expect(
      JSON.parse(store.get('price_stale_alert:STOCK:AAPL')!),
    ).toMatchObject({ runStartedAt: '2026-10-07T15:20:00.000Z' });
  });

  it('remembers nothing when every email fails, so the next check retries', async () => {
    makeStale('AAPL');
    mockMail.sendStalePriceAlert.mockResolvedValue(false);

    await service.check(NOW);

    expect(mockRedis.setMany).not.toHaveBeenCalled();
  });

  it('remembers the alert when at least one email went out', async () => {
    makeStale('AAPL');
    mockMail.sendStalePriceAlert
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await service.check(NOW);

    expect(store.has('price_stale_alert:STOCK:AAPL')).toBe(true);
  });

  it('ignores a market that opened less than 20 minutes ago', async () => {
    // 13:10 UTC: the US window opened at 13:00 — the price is still the
    // previous session's, which is expected, not stale.
    const justOpened = new Date('2026-10-07T13:10:00Z');
    jest.setSystemTime(justOpened);
    makeStale('AAPL', 16 * 60);

    await service.check(justOpened);

    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('ignores a listing whose market is closed (HK at 16:00 UTC)', async () => {
    // No HK price at all — would be "stale" if the market were open.
    await service.check(NOW);
    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('does nothing during the boot grace period', async () => {
    makeStale('AAPL');
    await service.check(new Date(BOOT.getTime() + 10 * 60_000));
    expect(mockRefresh.collectTrackedListings).not.toHaveBeenCalled();
  });

  it('does nothing without ADMIN_EMAILS', async () => {
    makeStale('AAPL');
    adminEmails = undefined;
    await service.check(NOW);
    expect(mockRefresh.collectTrackedListings).not.toHaveBeenCalled();
  });

  it('does nothing while Redis is unavailable', async () => {
    makeStale('AAPL');
    mockRedis.isAvailable = false;
    await service.check(NOW);
    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('skips the check when a Redis read fails', async () => {
    makeStale('AAPL');
    mockRedis.mgetOrThrow.mockRejectedValueOnce(new Error('READONLY'));
    await service.check(NOW);
    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
  });

  it('reports a listing with no price record at all', async () => {
    store.delete('price:STOCK:AAPL');
    await service.check(NOW);
    expect(sentParams().rows.map((r) => [r.listing, r.fetchedAt])).toEqual([
      ['AAPL', null],
    ]);
  });

  it('keeps a dead listing ignored after its 7-day alert state would expire', async () => {
    // Failing for 3 days and reported on day 1: ignored. Each check renews
    // the alarm's memory, so the listing does not come back as NEW.
    makeStale('AAPL', 3 * 24 * 60);
    store.set(
      'price_health:STOCK:AAPL',
      JSON.stringify({
        firstFailedAt: minutesBefore(NOW, 3 * 24 * 60),
        lastFailedAt: minutesBefore(NOW, 1),
        failCount: 500,
        lastError: 'Finnhub HTTP 404',
        provider: 'FINNHUB',
      }),
    );
    const state = {
      alertedAt: minutesBefore(NOW, 3 * 24 * 60 - 20),
      runStartedAt: minutesBefore(NOW, 3 * 24 * 60),
    };
    store.set('price_stale_alert:STOCK:AAPL', JSON.stringify(state));

    await service.check(NOW);

    expect(mockMail.sendStalePriceAlert).not.toHaveBeenCalled();
    expect(mockRedis.setMany).toHaveBeenCalledWith([
      {
        key: 'price_stale_alert:STOCK:AAPL',
        value: JSON.stringify(state),
        ttlSeconds: 7 * 24 * 60 * 60,
      },
    ]);
  });

  it('leaves out US listings when Finnhub has no API key, and says so', async () => {
    heartbeat.finnhubConfigured = false;
    tracked = [
      AAPL,
      MSFT,
      { ticker: 'RY', canonicalSymbol: 'RY.TO', currency: 'CAD' },
    ];
    makeStale('AAPL');
    makeStale('RY.TO');

    await service.check(NOW);

    const params = sentParams();
    expect(params.rows.map((r) => r.listing)).toEqual(['RY.TO']);
    expect(params.rows[0].exchange).toBe('TO');
    expect(params.skippedNoFinnhubKey).toBe(2);
  });

  it('still emails, with unknown position counts, when counting fails', async () => {
    makeStale('AAPL');
    mockPrisma.position.findMany.mockRejectedValue(new Error('db down'));

    await service.check(NOW);

    expect(sentParams().rows[0].openPositions).toBeNull();
  });

  it('counts only open positions of the stale listings', async () => {
    makeStale('AAPL');
    await service.check(NOW);
    expect(mockPrisma.position.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetType: 'STOCK',
          deletedAt: null,
          NOT: { currentQuantity: 0 },
        }) as unknown,
      }),
    );
  });

  it('never lets a failing check reject the cron', async () => {
    mockRefresh.collectTrackedListings.mockRejectedValueOnce(new Error('db'));
    jest.setSystemTime(NOW);
    await expect(service.handleCron()).resolves.toBeUndefined();
  });
});
