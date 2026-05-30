import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import {
  buildNearestPriorResolver,
  isoDay,
} from '../common/nearest-prior-resolver';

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
const RESOLVED_SETTLED_TTL = 30 * 24 * 60 * 60; // 30 days
const RESOLVED_RECENT_TTL = 60 * 60; // 1 hour
const NULL_TTL = 5 * 60; // 5 minutes
// Days a `day` must be in the past before its nearest-prior resolution is
// treated as immutable. Sized to clear weekend + holiday gaps given the
// backfill cron cadence (`backfill.service.ts` → `@Cron('2 */6 * * *')`, 4×/day,
// i.e. 00:02/06:02/12:02/18:02 UTC). Revisit if that cadence changes.
const SETTLE_DAYS = 4;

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

    // Pass 2 — one range query per asset class for the whole miss set, then an
    // in-memory nearest-prior resolve (same sparse-series semantics as the NAV
    // sweep). Wider than strictly needed when one lookup pushes the day cap far
    // past others, but bounded by per-key history + the time index.
    const stockKeys = new Set<string>();
    const cryptoKeys = new Set<string>();
    let stockMaxDay: string | null = null;
    let cryptoMaxDay: string | null = null;
    for (const m of misses) {
      if (m.assetClass === 'STOCK') {
        stockKeys.add(m.key);
        if (stockMaxDay === null || m.day > stockMaxDay) stockMaxDay = m.day;
      } else {
        cryptoKeys.add(m.key);
        if (cryptoMaxDay === null || m.day > cryptoMaxDay) cryptoMaxDay = m.day;
      }
    }

    const [stockRows, cryptoRows] = await Promise.all([
      stockKeys.size > 0
        ? this.prisma.stockPriceHistory.findMany({
            where: {
              ticker: { in: [...stockKeys] },
              date: { lte: new Date(`${stockMaxDay!}T23:59:59.999Z`) },
            },
            select: { ticker: true, date: true, close: true },
          })
        : Promise.resolve(
            [] as Array<{ ticker: string; date: Date; close: Prisma.Decimal }>,
          ),
      cryptoKeys.size > 0
        ? this.prisma.cryptoPriceHistory.findMany({
            where: {
              cryptoAssetId: { in: [...cryptoKeys] },
              date: { lte: new Date(`${cryptoMaxDay!}T23:59:59.999Z`) },
            },
            select: { cryptoAssetId: true, date: true, priceUsd: true },
          })
        : Promise.resolve(
            [] as Array<{
              cryptoAssetId: string;
              date: Date;
              priceUsd: Prisma.Decimal;
            }>,
          ),
    ]);

    const resolveStock = buildNearestPriorResolver(
      stockRows.map((r) => ({
        key: r.ticker,
        day: isoDay(r.date),
        value: r.close,
      })),
    );
    const resolveCrypto = buildNearestPriorResolver(
      cryptoRows.map((r) => ({
        key: r.cryptoAssetId,
        day: isoDay(r.date),
        value: r.priceUsd,
      })),
    );

    const settleBefore = isoDay(
      new Date(Date.now() - SETTLE_DAYS * 24 * 60 * 60 * 1000),
    );
    // Resolve every miss, then fire all write-throughs concurrently (ioredis
    // pipelines concurrent commands on the single connection) so the cache
    // priming doesn't serialize N SETs on the hot path.
    const writes: Promise<void>[] = [];
    for (const m of misses) {
      const value =
        m.assetClass === 'STOCK'
          ? resolveStock(m.key, m.day)
          : resolveCrypto(m.key, m.day);
      result.set(historicalLookupKey(m), value);
      writes.push(this.writeThrough(m, value, settleBefore));
    }
    await Promise.all(writes);

    return result;
  }

  private async writeThrough(
    l: HistoricalCloseLookup,
    value: Decimal | null,
    settleBefore: string,
  ): Promise<void> {
    if (value === null) {
      await this.redis.set(this.cacheKey(l), NULL_SENTINEL, NULL_TTL);
      return;
    }
    const ttl =
      l.day < settleBefore ? RESOLVED_SETTLED_TTL : RESOLVED_RECENT_TTL;
    await this.redis.set(this.cacheKey(l), value.toString(), ttl);
  }
}
