import { createIntegrationPrisma } from './harness';
import {
  buildNearestPriorResolver,
  isoDay,
} from '../../src/common/nearest-prior-resolver';
import {
  HistoricalPriceCache,
  historicalLookupKey,
  type HistoricalCloseLookup,
} from '../../src/historical-data/historical-price-cache.service';
import type { RedisService } from '../../src/redis/redis.service';
import { Decimal } from '../../src/common/decimal';

/**
 * The nearest-prior resolution lives in SQL (a `LEFT JOIN LATERAL` per asset
 * class over the requested (key, day) pairs), so it can only be verified
 * against a real hypertable — a mocked Prisma would just be asserting the
 * string we wrote. These specs pin the SEMANTICS the calculators depend on:
 * carry-forward across weekends/holidays/backfill gaps, a genuine `null` (never
 * a fabricated 0) before a series starts, and no bleed between instruments.
 *
 * Redis is stubbed to a permanent miss so every lookup reaches Postgres.
 */
describe('HistoricalPriceCache (real hypertable)', () => {
  const prisma = createIntegrationPrisma();

  // Unique per instrument so these rows cannot collide with anything else.
  const TICK_A = 'ITEST_A';
  const TICK_B = 'ITEST_B';
  const COIN = 'itest-coin';

  const alwaysMissRedis = {
    mget: (keys: string[]) => Promise.resolve(keys.map(() => null)),
    set: () => Promise.resolve(),
  } as unknown as RedisService;

  const cache = new HistoricalPriceCache(prisma, alwaysMissRedis);

  const D = (v: string) => new Decimal(v);
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  const closeFor = (
    result: Map<string, Decimal | null>,
    lookup: HistoricalCloseLookup,
  ) => {
    const key = historicalLookupKey(lookup);
    // `has` vs value matters: an ABSENT key is a bug, a `null` value is a gap.
    expect(result.has(key)).toBe(true);
    const value = result.get(key);
    return value === null || value === undefined ? null : value.toString();
  };

  beforeAll(async () => {
    // A deliberately sparse series: Fri 2026-01-02, then a 5-day hole
    // (weekend + a holiday), then Wed 2026-01-07.
    await prisma.stockPriceHistory.createMany({
      data: [
        {
          ticker: TICK_A,
          date: day('2026-01-02'),
          close: D('100'),
          currency: 'USD',
        },
        {
          ticker: TICK_A,
          date: day('2026-01-07'),
          close: D('110'),
          currency: 'USD',
        },
        {
          ticker: TICK_B,
          date: day('2026-01-05'),
          close: D('55'),
          currency: 'USD',
        },
      ],
    });
    await prisma.cryptoPriceHistory.createMany({
      data: [
        { cryptoAssetId: COIN, date: day('2026-01-03'), priceUsd: D('60000') },
        { cryptoAssetId: COIN, date: day('2026-01-06'), priceUsd: D('61000') },
      ],
    });
  });

  afterAll(async () => {
    await prisma.stockPriceHistory.deleteMany({
      where: { ticker: { in: [TICK_A, TICK_B] } },
    });
    await prisma.cryptoPriceHistory.deleteMany({
      where: { cryptoAssetId: COIN },
    });
    await prisma.$disconnect();
  });

  it('returns the exact close when the day itself has a row', async () => {
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-02',
    };
    expect(closeFor(await cache.getCloses([l]), l)).toBe('100');
  });

  it('carries the prior close forward across a multi-day hole', async () => {
    const lookups: HistoricalCloseLookup[] = [
      '2026-01-03',
      '2026-01-04',
      '2026-01-05',
      '2026-01-06',
    ].map((d) => ({ assetClass: 'STOCK', key: TICK_A, day: d }));

    const result = await cache.getCloses(lookups);
    for (const l of lookups) {
      expect(closeFor(result, l)).toBe('100');
    }
  });

  it('picks up the next row once the series resumes', async () => {
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-09',
    };
    expect(closeFor(await cache.getCloses([l]), l)).toBe('110');
  });

  it('returns a genuine null — never 0 — for a day before the series starts', async () => {
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2025-12-31',
    };
    expect(closeFor(await cache.getCloses([l]), l)).toBeNull();
  });

  it('returns null for an instrument with no history at all', async () => {
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: 'ITEST_NOT_BACKFILLED',
      day: '2026-01-05',
    };
    expect(closeFor(await cache.getCloses([l]), l)).toBeNull();
  });

  it('does not bleed one ticker’s close into another', async () => {
    const a: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-06',
    };
    const b: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_B,
      day: '2026-01-06',
    };
    const result = await cache.getCloses([a, b]);
    expect(closeFor(result, a)).toBe('100');
    expect(closeFor(result, b)).toBe('55');
  });

  it('resolves stocks and crypto in the same batch, each from its own table', async () => {
    const stock: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-05',
    };
    const crypto: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-05',
    };
    const missing: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-01',
    };

    const result = await cache.getCloses([stock, crypto, missing]);
    expect(closeFor(result, stock)).toBe('100');
    expect(closeFor(result, crypto)).toBe('60000');
    expect(closeFor(result, missing)).toBeNull();
  });

  it('resolves crypto on its own table with the same rules as stocks', async () => {
    // Both asset classes now share ONE query body, parameterised by table and
    // column (ADR-68). So what these cases guard is no longer a duplicated
    // RULE — it is the IDENTIFIER MAPPING that unification made newly
    // fallible: that `CRYPTO` really reaches `crypto_price_history` /
    // `cryptoAssetId` / `priceUsd`, and reaches them for every rule the stock
    // path exercises.
    const exact: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-03',
    };
    const carried: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-05',
    };
    const resumed: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-08',
    };
    const beforeSeries: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: COIN,
      day: '2026-01-02',
    };
    const unknown: HistoricalCloseLookup = {
      assetClass: 'CRYPTO',
      key: 'itest-not-synced',
      day: '2026-01-05',
    };

    const result = await cache.getCloses([
      exact,
      carried,
      resumed,
      beforeSeries,
      unknown,
    ]);
    expect(closeFor(result, exact)).toBe('60000');
    expect(closeFor(result, carried)).toBe('60000');
    expect(closeFor(result, resumed)).toBe('61000');
    expect(closeFor(result, beforeSeries)).toBeNull();
    expect(closeFor(result, unknown)).toBeNull();
  });

  it('mixes resolved and gap pairs inside ONE asset class without confusing them', async () => {
    // The point is that a gap does not DROP OUT: the LEFT JOIN must still emit
    // a row for it, so the batch answers every pair it was given rather than
    // only the resolvable ones.
    const gap: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2025-12-31',
    };
    const resolved: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-07',
    };
    const otherGap: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_B,
      day: '2026-01-01',
    };
    const result = await cache.getCloses([gap, resolved, otherGap]);
    expect(closeFor(result, gap)).toBeNull();
    expect(closeFor(result, resolved)).toBe('110');
    expect(closeFor(result, otherGap)).toBeNull();
  });

  it('returns a Decimal, not a string or a float', async () => {
    // The wire type matters: callers do Decimal arithmetic on this (splits,
    // dividend factors), and a JS number would silently lose precision.
    // `isDecimal`, not `instanceof`: a value read from the database is an
    // instance of Prisma's own copy of decimal.js (same setting as ours —
    // src/common/decimal.ts), so `instanceof` our class is false.
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-02',
    };
    const value = (await cache.getCloses([l])).get(historicalLookupKey(l));
    expect(Decimal.isDecimal(value)).toBe(true);
    // The value really is Prisma's class, and it must still compute with
    // our setting (precision 50), not Prisma's default of 20.
    expect(value instanceof Decimal).toBe(false);
    expect(value?.div(3).toString()).toBe(`33.${'3'.repeat(48)}`);
    expect(value?.eq(new Decimal('100'))).toBe(true);
  });

  it('agrees, day for day, with the pure TS resolver used elsewhere in the app', async () => {
    // The nearest-prior rule has TWO production implementations: this SQL, and
    // `buildNearestPriorResolver`, which `nav-history.service` and
    // `benchmark-history.service` still use. If they ever disagree, the same
    // instrument on the same day would price differently on `/positions/open`
    // than on `/portfolio/nav/history`. Nothing in the type system can catch
    // that, so it is asserted here: same rows in, same answer out, across a
    // day grid that covers before / on / between / after the series.
    const rows = await prisma.stockPriceHistory.findMany({
      where: { ticker: { in: [TICK_A, TICK_B] } },
      select: { ticker: true, date: true, close: true },
    });
    const resolveInTs = buildNearestPriorResolver(
      rows.map((r) => ({
        key: r.ticker,
        day: isoDay(r.date),
        value: r.close,
      })),
    );

    const days = [
      '2025-12-30',
      '2025-12-31',
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
      '2026-01-05',
      '2026-01-06',
      '2026-01-07',
      '2026-01-08',
      '2026-02-01',
    ];
    const lookups: HistoricalCloseLookup[] = [];
    for (const key of [TICK_A, TICK_B]) {
      for (const d of days) {
        lookups.push({ assetClass: 'STOCK', key, day: d });
      }
    }

    const fromSql = await cache.getCloses(lookups);
    for (const l of lookups) {
      const expected = resolveInTs(l.key, l.day);
      expect({ ...l, close: closeFor(fromSql, l) }).toEqual({
        ...l,
        close: expected === null ? null : expected.toString(),
      });
    }
  });

  it('resolves a repeated lookup once and answers every occurrence', async () => {
    const l: HistoricalCloseLookup = {
      assetClass: 'STOCK',
      key: TICK_A,
      day: '2026-01-04',
    };
    const result = await cache.getCloses([l, l, l]);
    expect(result.size).toBe(1);
    expect(closeFor(result, l)).toBe('100');
  });
});
