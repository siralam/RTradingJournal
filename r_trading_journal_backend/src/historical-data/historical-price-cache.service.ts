import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal } from '../common/decimal';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { isoDay } from '../common/nearest-prior-resolver';

export type HistoricalAssetClass = 'STOCK' | 'CRYPTO';

/**
 * A single point lookup: the nearest-prior **raw** close (≤ `day`) for one
 * instrument, on a UTC calendar day.
 *   - STOCK → `key` is the (canonical) ticker, value from `stock_price_history`.
 *   - CRYPTO → `key` is the `cryptoAssetId`, value from `crypto_price_history`.
 */
export interface HistoricalCloseLookup {
  assetClass: HistoricalAssetClass;
  key: string;
  /** ISO `YYYY-MM-DD` (UTC). As-of day; resolves to the close on/before it. */
  day: string;
}

/** Map key for a lookup result (`assetClass:key:day`). */
export const historicalLookupKey = (l: HistoricalCloseLookup): string =>
  `${l.assetClass}:${l.key}:${l.day}`;

// Cached value sentinel for "no close on/before this day" (e.g. the series
// starts after the requested day, or the day is not yet backfilled). Stored so
// repeat lookups of a genuine gap don't re-hit Postgres — never coerced to 0.
const NULL_SENTINEL = '__GAP__';

// A resolved close for a (ticker, calendar-day) is an immutable market fact, so
// a long TTL is safe — BUT only once the day is far enough in the past that the
// backfill has surely filled any closer trading day. For a *recent* `day` a
// nearer close may still be backfilled (which would change the nearest-prior
// answer), so cache those briefly. A genuine gap is cached very briefly so a
// freshly-backfilled day self-heals quickly.
//
// Operational caveat: the long TTL trusts that backfill is healthy within
// SETTLE_DAYS. If backfill stalls for a key for longer than that, a settled
// lookup can carry an *older* real close forward for up to 30 days even after
// the missing day finally lands. The served value is always a genuine prior
// close (never a fabricated 0), and the recovery action is a Redis flush of the
// `histpx:*` namespace — we deliberately do NOT consult `BackfillState` per key
// here, as that DB read on every hot lookup would defeat the cache.
// The long TTL encodes "a resolved close is an immutable market fact". A
// PROVISIONAL close (ADR-76) is deliberately mutable — it exists to be replaced
// by the settled bar — so it is never eligible for it, regardless of how old
// the queried day is. Without this a provisional close first read once its day
// is already older than SETTLE_DAYS gets pinned for a month, and keeps being
// served after the real close has corrected the table; nothing invalidates this
// namespace on ingest, so the only recovery would be a manual `histpx:*` flush.
// That case is not hypothetical — it is exactly the never-reconciled row the
// feature was built for (Yahoo returning close:null indefinitely).
const RESOLVED_SETTLED_TTL = 30 * 24 * 60 * 60; // 30 days
const RESOLVED_RECENT_TTL = 60 * 60; // 1 hour
const NULL_TTL = 5 * 60; // 5 minutes
// Days a `day` must be in the past before its nearest-prior resolution is
// treated as immutable. Sized to clear weekend + holiday gaps given the
// backfill cron cadence (`backfill.service.ts` → `@Cron('2 */6 * * *')`, 4×/day,
// i.e. 00:02/06:02/12:02/18:02 UTC). Revisit if that cadence changes.
const SETTLE_DAYS = 4;

/** One row of the nearest-prior LATERAL query: `close` is null for a gap. */
interface LateralCloseRow {
  key: string;
  day: string;
  close: Decimal | null;
  /**
   * True when the resolved close came from a PROVISIONAL stock bar (ADR-76) —
   * our own post-session live quote standing in for a settled bar the provider
   * has not published yet. Always false for crypto, which has no such concept.
   *
   * `null` means the LATERAL matched no row, so there is no provenance to
   * report. Deliberately NOT coalesced to `false`: "no row" is not "settled",
   * and collapsing them would be a fabricated sentinel (convention 14). It is
   * always accompanied by a null `close`, which every consumer must branch on
   * first.
   */
  isProvisional: boolean | null;
}

/** A resolved close plus the provenance that decides how long it may be cached. */
interface ResolvedClose {
  value: Decimal | null;
  /** `null` only when `value` is null (no row matched) — see LateralCloseRow. */
  isProvisional: boolean | null;
}

/**
 * Map key for one (instrument key, day) pair inside a single asset class. Not
 * the same as {@link historicalLookupKey} — the LATERAL queries are already
 * split per asset class, so the class is not part of the key.
 */
const lateralPairKey = (key: string, day: string): string =>
  `${key}\u0000${day}`;

const toLateralMap = (
  rows: readonly LateralCloseRow[],
): Map<string, ResolvedClose> => {
  const map = new Map<string, ResolvedClose>();
  for (const r of rows)
    map.set(lateralPairKey(r.key, r.day), {
      value: r.close,
      isProvisional: r.isProvisional,
    });
  return map;
};

/**
 * Shared point-lookup cache for **raw, immutable** historical closes.
 *
 * Cache-first, Postgres-fallback. The Redis key is
 * `histpx:{STOCK|CRYPTO}:{key}:{day}` and the value is the nearest-prior close
 * `≤ day` (carry-forward over weekends/holidays/backfill gaps), or a null
 * sentinel. Values are RAW closes — never split-adjusted; corporate-action
 * adjustment is the caller's concern and is applied at compute time so the
 * cached fact stays immutable (see `DECISIONS.md`).
 *
 * First consumer: benchmark `atEntry` / closed-window-end resolution
 * (`BenchmarkPriceService`). Designed to be reused by future historical-price
 * readers (e.g. `nav-on-date`).
 */
@Injectable()
export class HistoricalPriceCache {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  private cacheKey(l: HistoricalCloseLookup): string {
    return `histpx:${l.assetClass}:${l.key}:${l.day}`;
  }

  /**
   * Resolve the nearest-prior close for each lookup. Returns a map keyed by
   * {@link historicalLookupKey}; a value of `null` means "no close on/before
   * that day" (a genuine gap — never a fabricated 0). Lookups are de-duplicated,
   * so the same (class, key, day) costs at most one cache read + one resolve.
   */
  async getCloses(
    lookups: readonly HistoricalCloseLookup[],
  ): Promise<Map<string, Decimal | null>> {
    const result = new Map<string, Decimal | null>();
    if (lookups.length === 0) return result;

    // De-dup identical (class, key, day) triples.
    const unique = new Map<string, HistoricalCloseLookup>();
    for (const l of lookups) unique.set(historicalLookupKey(l), l);

    // Pass 1 — Redis, one batched MGET for the whole de-duped set (a closed
    // page of 50 positions is up to 100 keys; a per-key GET loop would serialize
    // that many round-trips on the hot read path).
    const uniqueEntries = [...unique.values()];
    const cachedValues = await this.redis.mget(
      uniqueEntries.map((l) => this.cacheKey(l)),
    );
    const misses: HistoricalCloseLookup[] = [];
    uniqueEntries.forEach((l, i) => {
      const cached = cachedValues[i];
      const mapKey = historicalLookupKey(l);
      if (cached === NULL_SENTINEL) {
        result.set(mapKey, null);
      } else if (cached != null) {
        result.set(mapKey, new Decimal(cached));
      } else {
        misses.push(l);
      }
    });
    if (misses.length === 0) return result;

    // Pass 2 — resolve every miss with ONE query per asset class that returns
    // EXACTLY ONE ROW PER LOOKUP: a `LEFT JOIN LATERAL … ORDER BY date DESC
    // LIMIT 1` over the (key, day) pairs, so each pair costs one backward seek
    // on the `(ticker, date)` / `(cryptoAssetId, date)` primary key.
    //
    // This shape is deliberate. The obvious alternative — pull the whole date
    // range for every missing key and resolve nearest-prior in memory — makes
    // the work proportional to how long the backfill has been running, not to
    // how much we asked for: measured in production-shaped data, answering ~50
    // lookups loaded 16,144 rows, and Postgres was only 6ms of the ~143ms. The
    // rest was Node building 16,144 `Decimal` objects it then threw away, on
    // the single event loop that every other concurrent request shares. A
    // lower `date` bound does not fix that — the earliest lookup day is a
    // position's entry date, which is years old and gets older — so the cost is
    // bounded by lookup COUNT instead.
    //
    // Also rejected: one `findFirst` per lookup — same cost shape, but N
    // round-trips against a small connection pool.
    //
    // A pair the query does not return is a thrown error, never `null`: `null`
    // means "resolved, no close on/before that day". A missing pair means the
    // query no longer matches the list it was built from (a code bug, not a
    // market gap), so there is no honest partial answer. This differs on
    // purpose from the missing-live-price policy (ADR-61), which is about
    // missing market data.
    const stockMisses = misses.filter((m) => m.assetClass === 'STOCK');
    const cryptoMisses = misses.filter((m) => m.assetClass === 'CRYPTO');
    if (stockMisses.length + cryptoMisses.length !== misses.length) {
      // A third `HistoricalAssetClass` would be silently dropped by BOTH
      // filters and then surface below as "the query returned no row", which
      // points at the SQL instead of at this routing. Name the real cause.
      throw new Error(
        'Historical close lookup: an asset class has no query routed for it — ' +
          'add it to both the split above and `resolveCloses`.',
      );
    }

    const [stockCloses, cryptoCloses] = await Promise.all([
      this.resolveCloses('STOCK', stockMisses),
      this.resolveCloses('CRYPTO', cryptoMisses),
    ]);

    const settleBefore = isoDay(
      new Date(Date.now() - SETTLE_DAYS * 24 * 60 * 60 * 1000),
    );
    // Two passes on purpose: validate and record EVERY miss first, then start
    // the write-throughs. Interleaving them would leave the already-started
    // Redis writes floating if a later pair failed validation.
    const resolvedMisses: Array<{
      lookup: HistoricalCloseLookup;
      resolved: ResolvedClose;
    }> = [];
    for (const m of misses) {
      const resolved = m.assetClass === 'STOCK' ? stockCloses : cryptoCloses;
      const pairKey = lateralPairKey(m.key, m.day);
      // ABSENT key and a `null` VALUE mean different things here and must not
      // be merged by a `??`: `null` is a resolved gap, absent is a broken
      // query. Read once and branch on the absence explicitly.
      const entry = resolved.has(pairKey) ? resolved.get(pairKey) : undefined;
      if (entry === undefined) {
        // Structurally impossible: the LATERAL join emits one row per input
        // pair, so a missing entry means the query no longer matches the pair
        // list it was built from. Fail loudly rather than record it as a gap —
        // a fabricated gap is indistinguishable from a real one downstream.
        throw new Error(
          `Historical close lookup returned no row for ${m.assetClass}:${m.key}:${m.day}`,
        );
      }
      result.set(historicalLookupKey(m), entry.value);
      resolvedMisses.push({ lookup: m, resolved: entry });
    }

    // Fire all write-throughs concurrently (ioredis pipelines concurrent
    // commands on the single connection) so the cache priming doesn't
    // serialize N SETs on the hot path.
    await Promise.all(
      resolvedMisses.map((r) =>
        this.writeThrough(r.lookup, r.resolved, settleBefore),
      ),
    );

    return result;
  }

  /**
   * Nearest-prior close per (instrument key, day) for ONE asset class, one row
   * per input pair. Returns a map keyed by {@link lateralPairKey}; a present
   * key with a `null` value is a genuine "no close on/before that day".
   *
   * Stock and crypto share ONE body on purpose. They differ only in table and
   * column, they have no independent callers, and they must change
   * together — the profile `.agent/rules/technical-best-practises.md` calls the
   * expensive kind of duplication, not the cheap kind. `Prisma.raw` carries the
   * identifiers because SQL cannot parameterise a table or column name; the
   * values are compile-time string-literal constants, never caller input, so
   * this is injection-safe. Same pattern, same two tables, same reasoning as
   * `NavHistoryService.priceSeed`.
   *
   * Only the real-DB suite can test this SQL
   * (`test/integration/historical-price-cache.int-spec.ts`, run with
   * `npm run test:integration`). The unit tests answer from the pure TS resolver,
   * so a change like `<=` → `<` here keeps every unit test green. A green
   * `npm test` is never enough to change this query.
   */
  private async resolveCloses(
    assetClass: HistoricalAssetClass,
    misses: readonly HistoricalCloseLookup[],
  ): Promise<Map<string, ResolvedClose>> {
    if (misses.length === 0) return new Map();
    const table: 'stock_price_history' | 'crypto_price_history' =
      assetClass === 'STOCK' ? 'stock_price_history' : 'crypto_price_history';
    const keyCol: 'ticker' | 'cryptoAssetId' =
      assetClass === 'STOCK' ? 'ticker' : 'cryptoAssetId';
    const valueCol: 'close' | 'priceUsd' =
      assetClass === 'STOCK' ? 'close' : 'priceUsd';
    const tableRef = Prisma.raw(`"${table}"`);
    const keyRef = Prisma.raw(`"${keyCol}"`);
    const valueRef = Prisma.raw(`"${valueCol}"`);
    // Only stock bars can be provisional; crypto has no settled-close concept
    // to stand in for. Selected as a literal `false` there so both classes keep
    // ONE query body rather than forking it for a stock-only column.
    //
    // Boundary note: this is the FIRST asymmetry between the two branches. The
    // shared body is still right — one column, one ternary, no flag parameter,
    // and "these must change together" still holds. A SECOND
    // class-specific column is where the litmus test flips and the bodies
    // should split instead of growing variants.
    const provRef = Prisma.raw(
      assetClass === 'STOCK' ? 'h."isProvisional"' : 'false',
    );

    const keys = misses.map((m) => m.key);
    const days = misses.map((m) => m.day);
    const rows = await this.prisma.$queryRaw<LateralCloseRow[]>`
      SELECT v.k AS "key", v.d AS "day", p."value" AS "close",
             p."prov" AS "isProvisional"
      FROM unnest(${keys}::text[], ${days}::text[]) AS v(k, d)
      LEFT JOIN LATERAL (
        SELECT h.${valueRef} AS "value", ${provRef} AS "prov"
        FROM ${tableRef} h
        WHERE h.${keyRef} = v.k AND h."date" <= v.d::date
        ORDER BY h."date" DESC
        LIMIT 1
      ) p ON TRUE
    `;
    return toLateralMap(rows);
  }

  private async writeThrough(
    l: HistoricalCloseLookup,
    resolved: ResolvedClose,
    settleBefore: string,
  ): Promise<void> {
    if (resolved.value === null) {
      await this.redis.set(this.cacheKey(l), NULL_SENTINEL, NULL_TTL);
      return;
    }
    // A provisional close never earns the immutable-fact TTL, however old the
    // queried day is: it exists to be replaced, and nothing invalidates this
    // namespace when the replacement lands. `isProvisional` is non-null here
    // because the null-value branch above already returned.
    const ttl =
      l.day < settleBefore && resolved.isProvisional === false
        ? RESOLVED_SETTLED_TTL
        : RESOLVED_RECENT_TTL;
    await this.redis.set(this.cacheKey(l), resolved.value.toFixed(), ttl);
  }
}
