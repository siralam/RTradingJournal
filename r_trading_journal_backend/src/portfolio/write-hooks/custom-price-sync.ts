import { Prisma } from '@prisma/client';
import { Decimal } from '../../common/decimal';

type Tx = Prisma.TransactionClient;

/**
 * ADR-51 write-through: a BUY/SELL written to a CUSTOM position IS a fresh
 * price observation, so — when it is the position's LATEST observation — it
 * auto-updates the stored `manualPrice` / `manualPriceUpdatedAt`. This keeps
 * the stored "last known price" in lockstep with what the read paths already
 * resolve as the effective current price, so the user never sees a current
 * price that differs from the stored manual value (owner request, 2026-07-03).
 *
 * "Latest" is checked against BOTH:
 *   - every OTHER surviving BUY/SELL of the position (a backdated insert —
 *     older than an existing trade — must never overwrite the price), and
 *   - the current manual anchor (`manualPriceUpdatedAt`) — a trade older than
 *     an explicit user re-price must never clobber it.
 * Ties (equal instants) go to the new write. The anchor is stamped with the
 * TRANSACTION's own date (the observation instant), unlike the manual
 * endpoint which stamps "now" — the anchor should sit where the observation
 * actually happened on the interpolation timeline.
 *
 * Deliberately NOT run on delete: removing a trade record does not un-know
 * the last known price (the synced value simply survives as the standing
 * manual anchor); a wrong synced price is one click away in the price editor.
 *
 * Call AFTER the transaction row mutation, inside the same `$transaction`.
 * Returns the PREVIOUS anchor date when a sync happened (null otherwise) —
 * the caller MUST fold `customAnchorReachBackDate(tx, position, previous
 * anchor)` into its eviction day: moving the manual anchor off its old day
 * un-masks any same-day trade there, reshaping the segment that led into it
 * (the same masked-trade pathology the manual-price endpoint evicts for).
 */
export async function syncCustomManualPriceFromTrade(
  tx: Tx,
  position: {
    id: string;
    assetType: string;
    manualPrice: Decimal | null;
    manualPriceUpdatedAt: Date | null;
  },
  txn: {
    id: string;
    type: string;
    date: Date;
    quantity: Decimal | null;
    price: Decimal | null;
    deletedAt: Date | null;
  },
  options?: {
    /**
     * The EDIT path sets this when the edited transaction WAS the anchor
     * source (its pre-edit date equals the current anchor instant — the sync
     * stamps anchors with the txn's own date, so an exact match means the
     * anchor came from this very trade; a manual re-price stamps `now()`,
     * which can't realistically collide with a txn instant). In that case the
     * skip-if-older guard would misfire — backdating the anchor trade would
     * orphan the old synced price — so instead the anchor is RE-DERIVED from
     * whatever is now the position's latest observation.
     */
    rederiveFromLatest?: boolean;
  },
): Promise<{ synced: boolean; previousAnchorDate: Date | null }> {
  const notSynced = { synced: false, previousAnchorDate: null };
  if (position.assetType !== 'CUSTOM') return notSynced;

  if (options?.rederiveFromLatest) {
    const latest = await tx.transaction.findFirst({
      where: {
        positionId: position.id,
        deletedAt: null,
        type: { in: ['BUY', 'SELL'] },
        quantity: { not: null },
        price: { not: null },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      select: { date: true, price: true },
    });
    // No observation left (the anchor trade became a DIVIDEND, etc.): keep
    // the standing last-known price — same rationale as delete-never-unsyncs.
    if (!latest?.price) return notSynced;
    // Idempotence: a remarks-only edit of the anchor trade re-derives to the
    // identical anchor — skip the write (and the extra eviction it would fold).
    if (
      position.manualPrice !== null &&
      position.manualPriceUpdatedAt !== null &&
      latest.date.getTime() === position.manualPriceUpdatedAt.getTime() &&
      latest.price.eq(position.manualPrice)
    ) {
      return notSynced;
    }
    await tx.position.update({
      where: { id: position.id },
      data: { manualPrice: latest.price, manualPriceUpdatedAt: latest.date },
    });
    return { synced: true, previousAnchorDate: position.manualPriceUpdatedAt };
  }
  // Only a surviving, priced-and-quantified BUY/SELL is a price observation —
  // the same predicate the interpolation anchor builder uses.
  if (
    txn.deletedAt !== null ||
    (txn.type !== 'BUY' && txn.type !== 'SELL') ||
    !txn.quantity ||
    !txn.price
  ) {
    return notSynced;
  }
  if (
    position.manualPriceUpdatedAt !== null &&
    txn.date < position.manualPriceUpdatedAt
  ) {
    return notSynced;
  }
  // Must also be the latest among the position's OTHER trades — guards the
  // legacy case where no manual anchor exists yet but later trades do (a
  // backdated insert must not become the "latest" price).
  const laterOther = await tx.transaction.findFirst({
    where: {
      positionId: position.id,
      id: { not: txn.id },
      deletedAt: null,
      type: { in: ['BUY', 'SELL'] },
      date: { gt: txn.date },
    },
    select: { id: true },
  });
  if (laterOther !== null) return notSynced;

  await tx.position.update({
    where: { id: position.id },
    data: { manualPrice: txn.price, manualPriceUpdatedAt: txn.date },
  });
  return {
    synced: true,
    previousAnchorDate: position.manualPriceUpdatedAt,
  };
}
