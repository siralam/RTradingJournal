import { Prisma } from '@prisma/client';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createIntegrationPrisma, seedTestAccount } from './harness';
import { AdminDataHealthService } from '../../src/admin/admin-data-health.service';
import { StockBackfiller } from '../../src/historical-data/stock-backfiller';
import type { YahooProvider } from '../../src/market-data/providers/yahoo.provider';
import {
  HistoricalPriceCache,
  historicalLookupKey,
  type HistoricalCloseLookup,
} from '../../src/historical-data/historical-price-cache.service';
import type { RedisService } from '../../src/redis/redis.service';
import { LivePriceReconcileListener } from '../../src/market-data/live-price-reconcile.listener';
import { ProvisionalCloseService } from '../../src/historical-data/provisional-close.service';
import { Logger } from '@nestjs/common';

/**
 * The two halves of ADR-76's provisional marker that only real SQL / real
 * behaviour can verify:
 *
 *  1. **The settled overwrite clears the flag.** It lives in an `ON CONFLICT …
 *     DO UPDATE SET` clause, which a Prisma mock cannot execute — it would only
 *     be asserting the string we wrote. If `isProvisional = false` ever falls
 *     out of that clause, a corrected row stays flagged forever and the
 *     staleness alarm reports a problem that no longer exists. Every unit test
 *     would stay green.
 *  2. **A provisional close never earns the 30-day "immutable fact" TTL.**
 *     Nothing invalidates the `histpx:` namespace on ingest, so a provisional
 *     value pinned for a month keeps being served after the real close has
 *     corrected the table — recoverable only by a manual namespace flush. The
 *     provenance is carried out of a `LEFT JOIN LATERAL`, so again only the
 *     database can answer.
 *
 * Same rationale as `historical-price-cache.int-spec.ts` and
 * `backfill-claim.int-spec.ts`: where the semantics are the database's, only
 * the database can answer.
 */
describe('Provisional closes (real database)', () => {
  const prisma = createIntegrationPrisma();

  const TICK = 'ITEST_PROV';
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  // Records every TTL the cache writes so the eligibility rule is observable.
  const ttlByKey = new Map<string, number>();
  const recordingRedis = {
    mget: (keys: string[]) => Promise.resolve(keys.map(() => null)),
    set: (key: string, _value: string, ttl?: number) => {
      if (ttl !== undefined) ttlByKey.set(key, ttl);
      return Promise.resolve();
    },
  } as unknown as RedisService;

  const cache = new HistoricalPriceCache(prisma, recordingRedis);

  const seedRow = async (
    date: string,
    close: string,
    isProvisional: boolean,
  ) => {
    await prisma.$executeRaw`
      INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
      VALUES (${TICK}, ${date}::date, ${close}::numeric, 'USD', ${isProvisional})
      ON CONFLICT ("ticker", "date") DO UPDATE
        SET "close" = EXCLUDED."close", "isProvisional" = EXCLUDED."isProvisional"
    `;
  };

  const readRow = async (date: string) => {
    const rows = await prisma.$queryRaw<
      Array<{ close: Prisma.Decimal; isProvisional: boolean }>
    >`
      SELECT "close", "isProvisional" FROM "stock_price_history"
      WHERE "ticker" = ${TICK} AND "date" = ${date}::date
    `;
    return rows[0];
  };

  beforeEach(async () => {
    ttlByKey.clear();
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${TICK}`;
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${TICK}`;
    await prisma.$disconnect();
  });

  it('clears isProvisional when the settled close overwrites the row', async () => {
    await seedRow('2026-09-11', '85.18', true);

    // Drive the REAL backfiller upsert, with only the provider stubbed.
    const yahoo = {
      getDailyHistory: () =>
        Promise.resolve({
          currency: 'USD',
          bars: [{ date: '2026-09-11', close: '85.40' }],
          splits: [],
          dividends: [],
        }),
    } as unknown as YahooProvider;
    const backfiller = new StockBackfiller(prisma, yahoo, new EventEmitter2());

    await backfiller.backfillKey(TICK, {
      earliestFilled: day('2026-09-01'),
      latestFilled: day('2026-09-10'),
    });

    const row = await readRow('2026-09-11');
    expect(row.close.equals(new Prisma.Decimal('85.40'))).toBe(true);
    // The flag must come DOWN with the corrected value, not linger.
    expect(row.isProvisional).toBe(false);
  });

  it('denies the 30-day immutable-fact TTL to a provisional close', async () => {
    // A day far enough in the past to be "settled" by the cache's own rule…
    const oldDay = '2026-01-05';
    await seedRow(oldDay, '85.18', true);

    const lookup: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK,
      day: oldDay,
    };
    await cache.getCloses([lookup]);

    const ttl = ttlByKey.get(`histpx:STOCK:${TICK}:${oldDay}`);
    // 1 hour, not 30 days: a provisional value exists to be replaced, and
    // nothing invalidates this namespace when the replacement lands.
    expect(ttl).toBe(60 * 60);
    // …and the value itself is still served correctly. A TTL assertion alone
    // would pass even if the provisional close were dropped on the floor.
    const served = await cache.getCloses([lookup]);
    expect(served.get(historicalLookupKey(lookup))?.toString()).toBe('85.18');
  });

  it('does not let the ADR-36 heal read back a provisional bar', async () => {
    // The echo loop: a provisional bar IS the live cache's own price written
    // into history. Without `isProvisional = false` in the heal's query, the
    // heal reads it straight back and overwrites the live record with it —
    // replacing the honest `providerAsOf` with the heal's midnight anchor and
    // recomputing `change` against a possibly-provisional basis. The clause
    // lives in raw SQL, so a Prisma mock can only assert the string we wrote.
    await seedRow('2026-01-08', '80.00', false); // settled, older
    await seedRow('2026-01-09', '85.18', true); // provisional, newer

    const written: string[] = [];
    const healRedis = {
      get: () =>
        Promise.resolve(
          JSON.stringify({
            ticker: TICK,
            assetType: 'STOCK',
            price: 70,
            updatedAt: '2026-01-07T12:00:00.000Z',
            providerAsOf: '2026-01-07T12:00:00.000Z',
          }),
        ),
      set: (_k: string, v: string) => {
        written.push(v);
        return Promise.resolve();
      },
    } as unknown as RedisService;

    // Sunday, every market closed, so guard 1 lets the heal proceed.
    jest.useFakeTimers({ now: new Date('2026-01-11T12:00:00.000Z') });
    try {
      const listener = new LivePriceReconcileListener(prisma, healRedis);
      await listener.onCloseIngested({
        ticker: TICK,
        currency: 'USD',
        earliestDay: '2026-01-08',
      });
    } finally {
      jest.useRealTimers();
    }

    expect(written).toHaveLength(1);
    const healed = JSON.parse(written[0]) as { price: number };
    // The settled 80.00 — never our own provisional 85.18.
    expect(healed.price).toBe(80);
  });

  it('still gives a settled close of the same age the long TTL', async () => {
    // The discriminating half — without it the test above would pass even if
    // the long TTL had been removed outright.
    const oldDay = '2026-01-06';
    await seedRow(oldDay, '85.18', false);

    await cache.getCloses([{ assetClass: 'STOCK', key: TICK, day: oldDay }]);

    expect(ttlByKey.get(`histpx:STOCK:${TICK}:${oldDay}`)).toBe(
      30 * 24 * 60 * 60,
    );
  });

  it('carries provisional provenance across a nearest-prior carry-forward', async () => {
    // The resolved close for a LATER day comes from the provisional bar, so it
    // inherits its mutability — the value served is still provisional even
    // though the queried day is not the day the bar sits on.
    await seedRow('2026-01-05', '85.18', true);

    await cache.getCloses([
      { assetClass: 'STOCK', key: TICK, day: '2026-01-09' },
    ]);

    expect(ttlByKey.get(`histpx:STOCK:${TICK}:2026-01-09`)).toBe(60 * 60);
  });
});

/**
 * The writer against real SQL. The unit suite can only assert the statement we
 * hand Prisma; `ON CONFLICT … DO NOTHING` is the clause that guarantees a
 * provisional close can never overwrite a settled one, and only the database
 * can execute it. A drift to `DO UPDATE` would leave every unit test green
 * while silently downgrading real closes to our own estimates.
 *
 * Driven through a BENCHMARK ticker (always in the sweep universe regardless of
 * holdings), so no User/Portfolio/Position fixture is needed.
 */
describe('ProvisionalCloseService writer (real database)', () => {
  const prisma = createIntegrationPrisma();
  const BENCH = 'SPY';
  const DAY = '2026-09-11'; // Friday; the US close prints 20:00 UTC.

  const live = JSON.stringify({
    ticker: BENCH,
    // The current writer states the listing; a record without it is refused.
    listing: BENCH,
    assetType: 'STOCK',
    price: 148.31,
    updatedAt: '2026-09-12T09:00:00.000Z',
    providerAsOf: '2026-09-11T20:00:00.000Z',
  });

  const redis = {
    mget: (keys: string[]) =>
      Promise.resolve(
        keys.map((k) => (k === `price:STOCK:${BENCH}` ? live : null)),
      ),
  } as unknown as RedisService;

  const readBench = async () => {
    const rows = await prisma.$queryRaw<
      Array<{ close: Prisma.Decimal; isProvisional: boolean }>
    >`
      SELECT "close", "isProvisional" FROM "stock_price_history"
      WHERE "ticker" = ${BENCH} AND "date" = ${DAY}::date
    `;
    return rows[0];
  };

  // Saturday 10:00 UTC — every venue closed, so the market gate lets the write
  // through and the Friday vintage attributes to Friday. Passed in rather than
  // faked globally: fake timers replace the timers Prisma's pool relies on.
  const SAT = new Date('2026-09-12T10:00:00.000Z');

  const runSweep = (events: EventEmitter2) =>
    new ProvisionalCloseService(prisma, redis, events).sweep(SAT);

  beforeEach(async () => {
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${BENCH}`;
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${BENCH}`;
    await prisma.$disconnect();
  });

  it('writes the live close as a provisional bar when the day has no row', async () => {
    const events = new EventEmitter2();
    const seen: unknown[] = [];
    events.on('historical.close.ingested', (e) => seen.push(e));

    await runSweep(events);

    const row = await readBench();
    expect(row.close.equals(new Prisma.Decimal('148.31'))).toBe(true);
    expect(row.isProvisional).toBe(true);
    // The eviction consumer must hear about it, flagged so the ADR-36 heal
    // does not treat our own estimate as the provider's word.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      ticker: BENCH,
      earliestDay: DAY,
      provisional: true,
    });
  });

  it('finds an unreconciled provisional row through the real staleness query', async () => {
    // The unit spec mocks `$queryRaw`, which answers ANY query — deleting the
    // `isProvisional = true` or the date bound from the SQL would keep it
    // green. Only real SQL can pin the predicate (and the partial index it
    // relies on).
    await prisma.$executeRaw`
      INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
      VALUES (${BENCH}, DATE '2026-09-01', 100::numeric, 'USD', true),
             (${BENCH}, DATE '2026-09-02', 101::numeric, 'USD', false)
    `;
    const warned: string[] = [];
    const spy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((m: unknown) => {
        warned.push(String(m));
      });

    try {
      await runSweep(new EventEmitter2());
    } finally {
      spy.mockRestore();
    }

    const alarm = warned.find((w) => w.includes('unreconciled'));
    expect(alarm).toContain(`${BENCH}@2026-09-01`);
    // The settled row of the same vintage must not be reported.
    expect(alarm).not.toContain('2026-09-02');
  });

  it('never overwrites a settled close, and stays silent when it does not write', async () => {
    await prisma.$executeRaw`
      INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
      VALUES (${BENCH}, ${DAY}::date, 999.99::numeric, 'USD', false)
    `;
    const events = new EventEmitter2();
    const seen: unknown[] = [];
    events.on('historical.close.ingested', (e) => seen.push(e));

    await runSweep(events);

    const row = await readBench();
    // The provider's number, untouched.
    expect(row.close.equals(new Prisma.Decimal('999.99'))).toBe(true);
    expect(row.isProvisional).toBe(false);
    // No insert happened, so no NAV eviction should have been triggered — this
    // is the no-op path a restarted sweep takes for rows that already exist.
    expect(seen).toHaveLength(0);
  });
});

describe('AdminDataHealthService (real database)', () => {
  const prisma = createIntegrationPrisma();
  const service = new AdminDataHealthService(prisma);
  const KEY = 'ITEST_DH.HK';
  // Saturday 2026-09-12: rows dated before 2026-09-05 have waited over 7 days.
  const NOW = new Date('2026-09-12T10:00:00.000Z');

  beforeAll(async () => {
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${KEY}`;
    await prisma.$executeRaw`
      INSERT INTO "stock_price_history" ("ticker", "date", "close", "currency", "isProvisional")
      VALUES (${KEY}, DATE '2026-09-03', 84.00::numeric, 'HKD', false),
             (${KEY}, DATE '2026-09-04', 85.18::numeric, 'HKD', true),
             (${KEY}, DATE '2026-09-05', 85.50::numeric, 'HKD', true)
    `;

    const { portfolioId } = await seedTestAccount(prisma);
    const base = {
      portfolioId,
      assetType: 'STOCK' as const,
      exchange: 'HK',
      currency: 'HKD',
      entryDate: new Date('2026-01-02T00:00:00.000Z'),
    };
    await prisma.position.createMany({
      data: [
        // Counted: canonical symbol is the history key.
        { ...base, ticker: 'ITEST_DH', canonicalSymbol: KEY },
        // Counted: a legacy row with no canonical symbol falls back to ticker.
        { ...base, ticker: KEY, canonicalSymbol: null },
        // NOT counted: soft-deleted.
        {
          ...base,
          ticker: 'ITEST_DH',
          canonicalSymbol: KEY,
          deletedAt: new Date(),
        },
        // NOT counted: its canonical symbol is a different listing, even though
        // its ticker string matches the key.
        { ...base, ticker: KEY, canonicalSymbol: 'ITEST_DH.OTHER' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM "stock_price_history" WHERE "ticker" = ${KEY}`;
    await prisma.$disconnect();
  });

  it('lists only provisional rows older than the 7-day threshold, with real position counts', async () => {
    const res = await service.getUnreconciledCloses(
      { page: 1, pageSize: 200 },
      NOW,
    );

    const mine = res.data.filter((d) => d.ticker === KEY);
    // 09-04 has waited 8 days → listed. 09-05 has waited exactly 7 → not yet.
    // 09-03 is settled → never.
    expect(mine).toEqual([
      {
        ticker: KEY,
        date: '2026-09-04',
        close: '85.18',
        currency: 'HKD',
        positionCount: 2,
        isBenchmark: false,
      },
    ]);
  });
});
