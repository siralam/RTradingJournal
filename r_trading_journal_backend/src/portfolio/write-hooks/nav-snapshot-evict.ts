import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * NAV snapshot eviction primitive (design §6.5 — date-scoped invalidation).
 *
 * Invalidates the persisted daily NAV memoization for `portfolioId` from
 * `day` (a `YYYY-MM-DD` UTC calendar day) forward:
 *   1. DELETE every `nav_snapshot` row dated `>= day` — across ALL base
 *      currencies, because any data change re-values every base's series.
 *   2. Lower each `nav_snapshot_meta.computedThrough` to `min(it, day - 1)`,
 *      so the contiguous-frontier watermark no longer claims the deleted tail
 *      is authoritative. A later read recomputes only `[day, to]` (the tail),
 *      never the whole inception span.
 *
 * Takes a `tx` so the caller composes it into the SAME `$transaction` as the
 * originating mutation — eviction must be atomic with the write that caused it
 * (a committed mutation with a surviving stale snapshot would serve wrong NAV).
 *
 * Idempotent: re-running with the same (or a later) `day` only deletes already
 * absent rows and re-lowers an already-lowered watermark. `day` is a
 * compile-time-safe value (an event's own UTC day), never user-formatted SQL.
 *
 * NOTE: this does NOT pre-create a meta row. A portfolio whose snapshots were
 * never built has no meta row; there is nothing to evict and the next read
 * cold-builds from inception anyway. The `UPDATE ... WHERE "portfolioId" = …`
 * simply matches zero rows in that case.
 */
export async function evictNavSnapshotsFrom(
  tx: Tx,
  portfolioId: string,
  day: string,
): Promise<void> {
  const dayStart = new Date(`${day}T00:00:00.000Z`);
  await tx.navSnapshot.deleteMany({
    where: { portfolioId, date: { gte: dayStart } },
  });
  // `${day}::date - 1` is the prior calendar day; LEAST never raises the
  // watermark (a later eviction can only pull the frontier back, never push
  // it forward). `updatedAt` is set explicitly because @updatedAt does not
  // fire on raw SQL.
  await tx.$executeRaw`
    UPDATE "nav_snapshot_meta"
    SET "computedThrough" = LEAST("computedThrough", ${day}::date - 1),
        "updatedAt" = NOW()
    WHERE "portfolioId" = ${portfolioId}
  `;
}
