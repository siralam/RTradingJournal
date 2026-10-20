import { BackfillAssetClass, BackfillStatus } from '@prisma/client';
import { createIntegrationPrisma } from './harness';
import { BackfillService } from '../../src/historical-data/backfill.service';
import type { FxBackfiller } from '../../src/historical-data/fx-backfiller';
import type { StockBackfiller } from '../../src/historical-data/stock-backfiller';
import type { CryptoBackfiller } from '../../src/historical-data/crypto-backfiller';
import type {
  BackfillResult,
  BackfillWatermark,
} from '../../src/historical-data/asset-backfiller.interface';

/**
 * The settled-key eligibility rule (`claimBatch`) lives entirely in a Prisma `where`,
 * so the unit suite can only assert the SHAPE of the object we hand Prisma — it
 * re-states the query rather than executing it. Two properties that decide real
 * behaviour are invisible to that:
 *
 *  1. **`latestFilled: { lt: … }` must never match a NULL row.** the claim's
 *     deliberate omission (a symbol the provider has no data for stays dead
 *     instead of burning a call forever) rests on SQL three-valued logic:
 *     `NULL < timestamp` is UNKNOWN, so the row drops out. Nothing in the unit
 *     suite executes that. A well-meaning future edit to
 *     `OR [{ lt }, { equals: null }]` would flip the branch from "excludes every
 *     dead key" to "re-claims every dead key, every tick, forever" and every
 *     mock-shape assertion would stay green.
 *  2. **The weekday/crypto split behaves as intended against real rows** — a
 *     STOCK key holding Friday's close is NOT claimed on a Sunday, while a
 *     CRYPTO key holding Friday's is, because crypto trades through the weekend.
 *
 * Same rationale as `historical-price-cache.int-spec.ts`: where the semantics
 * are the database's, only the database can answer.
 *
 * Backfillers are stubbed so nothing reaches a provider; we assert purely on
 * WHICH keys the claim handed them.
 */
describe('BackfillService claim query (real database)', () => {
  const prisma = createIntegrationPrisma();

  // Namespaced so these rows cannot collide with anything else in the DB.
  const P = 'ITEST_CLAIM_';
  const fetched: string[] = [];

  const stubBackfiller = (assetClass: BackfillAssetClass) =>
    ({
      assetClass,
      discoverKeys: () => Promise.resolve([]),
      backfillKey: (key: string, watermark: BackfillWatermark) => {
        fetched.push(key);
        // Resolve with the watermark UNCHANGED: the no-progress shape, so a
        // claimed key stays claimable and the test cannot pass by accident.
        return Promise.resolve({
          earliestFilled: watermark.earliestFilled,
          latestFilled: watermark.latestFilled,
          exhausted: false,
        } satisfies BackfillResult);
      },
    }) as unknown as FxBackfiller & StockBackfiller & CryptoBackfiller;

  const service = new BackfillService(
    prisma,
    stubBackfiller(BackfillAssetClass.FX),
    stubBackfiller(BackfillAssetClass.STOCK),
    stubBackfiller(BackfillAssetClass.CRYPTO),
  );

  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  const seed = async (
    rows: Array<{
      assetClass: BackfillAssetClass;
      key: string;
      latestFilled: Date | null;
      status?: BackfillStatus;
    }>,
  ) => {
    await prisma.backfillState.createMany({
      data: rows.map((r) => ({
        assetClass: r.assetClass,
        key: r.key,
        status: r.status ?? BackfillStatus.DONE,
        earliestFilled: day('2000-01-03'),
        latestFilled: r.latestFilled,
      })),
    });
    // `updatedAt` is `@updatedAt`, so createMany stamps it at the CURRENT clock
    // — which under fake timers is the simulated date, and the once-per-tick
    // guard (`updatedAt < tickStart`) would then exclude the row. Force it well
    // before every simulated instant these specs use, so the rows are genuinely
    // claimable. (Real `NOW()` would not do: the fake clock is in 2024.)
    await prisma.$executeRaw`
      UPDATE "backfill_state" SET "updatedAt" = TIMESTAMPTZ '2023-01-01 00:00:00Z'
      WHERE "key" LIKE ${`${P}%`}
    `;
  };

  beforeEach(async () => {
    fetched.length = 0;
    await prisma.backfillState.deleteMany({
      where: { key: { startsWith: P } },
    });
  });

  afterAll(async () => {
    await prisma.backfillState.deleteMany({
      where: { key: { startsWith: P } },
    });
    await prisma.$disconnect();
  });

  afterEach(() => jest.useRealTimers());

  it('never claims a settled key whose latestFilled is NULL (deliberate omission)', async () => {
    // Wednesday 02:00 UTC — US closed, so STOCK is not deferred.
    jest.useFakeTimers({ now: day('2024-01-03') });
    await seed([
      {
        assetClass: BackfillAssetClass.STOCK,
        key: `${P}DEAD`,
        latestFilled: null,
      },
      {
        assetClass: BackfillAssetClass.STOCK,
        key: `${P}BEHIND`,
        latestFilled: day('2023-12-01'),
      },
    ]);

    await service.tick();

    expect(fetched).toContain(`${P}BEHIND`);
    expect(fetched).not.toContain(`${P}DEAD`);
  });

  it('claims a behind key again on a SECOND tick in the same UTC day', async () => {
    // The regression the 2026-09-09 per-tick retry fixed, against real SQL.
    //
    // Deliberately NOT on fake timers, unlike its siblings: Prisma generates
    // `@updatedAt` inside the query engine, not in JS, so it always carries the
    // real wall clock. Under a faked 2024 clock the first tick would stamp the
    // row with today's real date and the second tick's `tickStart` (2024) would
    // then exclude it for the WRONG reason, hiding whatever the settled branch
    // does. On the real clock the two ticks land in the same UTC day naturally,
    // which is exactly the condition the old `updatedAt < startOfTodayUtc`
    // guard blocked — and the fixture is dated far enough back that the
    // weekday/crypto bound is satisfied whatever day the suite runs.
    //
    // FX rather than STOCK, for the same real-clock reason: `deferStock` drops
    // stocks from the claim while the US market is open, so a STOCK fixture
    // would pass or fail depending on the hour the suite runs. FX is never
    // gated and sits on the same non-crypto branch, so it tests the same rule
    // deterministically.
    await seed([
      {
        assetClass: BackfillAssetClass.FX,
        key: `${P}RETRY`,
        latestFilled: day('2023-12-01'),
      },
    ]);

    await service.tick();
    expect(fetched.filter((k) => k === `${P}RETRY`)).toHaveLength(1);

    // Pin `updatedAt` to today's UTC midnight before the second tick. Two
    // reasons, both load-bearing:
    //  - Determinism. `@updatedAt` is stamped by the query engine, so relying on
    //    it landing before the next tick's `tickStart` makes the test a race
    //    against Node/Postgres clock skew — it passed only because unrelated
    //    work happened to sit between the ticks.
    //  - Discrimination. Midnight-today is `< now` (so the surviving
    //    once-per-tick guard admits it) but NOT `< startOfTodayUtc` (so the
    //    removed daily gate would still reject it). The assertion below
    //    therefore fails if that gate ever comes back, which is the whole point.
    await prisma.$executeRaw`
      UPDATE "backfill_state"
      SET "updatedAt" = date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
      WHERE "key" = ${`${P}RETRY`}
    `;

    await service.tick();

    expect(fetched.filter((k) => k === `${P}RETRY`)).toHaveLength(2);
  });

  it('leaves a weekday market alone over the weekend but still claims crypto', async () => {
    // Sunday 2024-01-07 02:00 UTC. Both keys hold Friday 2024-01-05.
    jest.useFakeTimers({ now: new Date('2024-01-07T02:00:00.000Z') });
    await seed([
      {
        assetClass: BackfillAssetClass.STOCK,
        key: `${P}WEEKDAY`,
        latestFilled: day('2024-01-05'),
      },
      {
        assetClass: BackfillAssetClass.CRYPTO,
        key: `${P}COIN`,
        latestFilled: day('2024-01-05'),
      },
    ]);

    await service.tick();

    // No session happened since Friday — re-fetching the equity is pure waste.
    expect(fetched).not.toContain(`${P}WEEKDAY`);
    // Crypto trades 24/7, so Saturday's candle really is missing.
    expect(fetched).toContain(`${P}COIN`);
  });

  it('still claims a weekday key that is genuinely missing Friday', async () => {
    // Same Sunday, but this key stopped at Thursday — a real gap, not a weekend.
    jest.useFakeTimers({ now: new Date('2024-01-07T02:00:00.000Z') });
    await seed([
      {
        assetClass: BackfillAssetClass.STOCK,
        key: `${P}GAP`,
        latestFilled: day('2024-01-04'),
      },
    ]);

    await service.tick();

    expect(fetched).toContain(`${P}GAP`);
  });
});
