import { Prisma } from '@prisma/client';
import { isoDay } from '../../common/nearest-prior-resolver';

type Tx = Prisma.TransactionClient;

/**
 * The earliest UTC calendar day (`YYYY-MM-DD`) a mutation affects, to pass to
 * `evictNavSnapshotsFrom`. Encodes the correctness-matrix trigger rule in ONE
 * place: a create/delete passes the single entity date; an EDIT passes
 * `[oldDate, newDate]` so a moved date evicts from whichever is earlier; a bulk
 * delete passes every removed entity's date. Requires at least one date (every
 * mutation has one).
 */
export function earliestAffectedDay(dates: Date[]): string {
  const min = dates.reduce((m, d) => (d < m ? d : m));
  return isoDay(min);
}

/**
 * ADR-51 reach-back for transaction mutations on a CUSTOM position.
 *
 * A CUSTOM position's historical price is interpolated through its own
 * BUY/SELL anchors, so a trade at day T is a BEND POINT: mutating it also
 * reshapes the PRECEDING segment `(prevAnchor, T)` — days that lie BEFORE the
 * mutated transaction's own date and are therefore missed by the generic
 * "evict from the txn date" rule (which is correct for market-priced
 * STOCK/CRYPTO, where a trade never changes earlier days' prices).
 *
 * Returns the extra date to fold into `earliestAffectedDay`: the latest
 * surviving BUY/SELL strictly before the UTC day of `earliestMutatedDate`
 * (day-granular, matching the interpolation model and the manual-price
 * endpoint's eviction bound), falling back to the position's `entryDate`.
 * `null` for STOCK/CRYPTO (no reach-back needed).
 *
 * Call AFTER the mutation inside the same `$transaction`, so archived rows
 * are already excluded and the surviving anchor set is the one the next
 * sweep will see. Applied to EVERY txn mutation on a CUSTOM position —
 * a DIVIDEND/OTHERS mutation is not an anchor change, but the slightly
 * earlier eviction day is harmless and one uniform rule beats a
 * type-branched one.
 */
export async function customAnchorReachBackDate(
  tx: Tx,
  position: { id: string; assetType: string; entryDate: Date },
  earliestMutatedDate: Date,
): Promise<Date | null> {
  if (position.assetType !== 'CUSTOM') return null;
  const dayStart = new Date(`${isoDay(earliestMutatedDate)}T00:00:00.000Z`);
  const prev = await tx.transaction.findFirst({
    where: {
      positionId: position.id,
      deletedAt: null,
      type: { in: ['BUY', 'SELL'] },
      date: { lt: dayStart },
    },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: { date: true },
  });
  return prev?.date ?? position.entryDate;
}

/**
 * Acquire the per-portfolio, transaction-scoped Postgres advisory lock that
 * serializes a read-path NAV recompute against a write-path eviction.
 *
 * Held until the surrounding transaction commits/rolls back (auto-released —
 * no manual unlock, pool-safe). Both `evictNavSnapshotsFrom` (write path) and
 * the snapshot read-through recompute (read path) MUST call this on their
 * transaction so the two can never interleave: an eviction can otherwise slip
 * between a recompute's sweep and its persist and be silently undone (stale
 * rows re-inserted, watermark restored). The lock key derivation lives HERE,
 * in one place, so the two paths can never compute a different key and stop
 * excluding each other.
 *
 * `hashtext` maps the portfolio id to int4 → cast to bigint for the single-key
 * `pg_advisory_xact_lock(bigint)` overload. A hash collision only makes two
 * unrelated portfolios occasionally wait — never a correctness problem.
 */
export async function acquirePortfolioSnapshotLock(
  tx: Tx,
  portfolioId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${portfolioId})::bigint)`;
}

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
  // Exclude any concurrent read-path recompute for this portfolio (same lock
  // key) so our delete + watermark-lower can't be undone by a recompute's
  // persist landing afterwards.
  await acquirePortfolioSnapshotLock(tx, portfolioId);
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
