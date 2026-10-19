import { PrismaClient } from '@prisma/client';
import '../src/prisma/prisma-decimal';
import { recomputePositionDenormalized } from '../src/portfolio/write-hooks/position-hooks';

/**
 * One-off backfill for the lifetime trade aggregates
 * (`lifetimeAvgEntryPrice` / `lifetimeAvgExitPrice` / `openedQuantity`) added in
 * migration `20260601000000_add_position_lifetime_aggregates`.
 *
 * Those columns are maintained going forward by the Transaction write hooks, but
 * rows created before the migration hold NULL until replayed. This script
 * replays each live position's transaction history through the SAME write-hook
 * function (`recomputePositionDenormalized`) — single source of truth, no
 * duplicated calculator logic — and persists the recomputed denormalized state.
 *
 * Re-running is value-safe (the transaction history is immutable, so it yields
 * the same column values), but it rewrites every live row unconditionally —
 * bumping `Position.updatedAt`, which invalidates the NAV-history cache for
 * every user. Run it sparingly.
 *
 * Only `deletedAt: null` positions are touched. Soft-deleted positions are
 * skipped on purpose: the delete path FREEZES their denormalized state (it does
 * NOT recompute — see PositionsService.delete, which preserves realisedPnl for
 * audit). Running the standard replay on them would see only their archived
 * (deletedAt-set) transactions and wipe that frozen state. Their new aggregate
 * columns therefore stay NULL — an accepted inconsistency, since nothing reads
 * aggregates off deleted rows.
 *
 * Usage: `npm run positions:backfill-aggregates`
 * Production: run once manually after deploying the migration.
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const positions = await prisma.position.findMany({
      where: { deletedAt: null },
      select: { id: true },
    });
    console.log(
      `Backfilling lifetime aggregates for ${positions.length} live positions...`,
    );
    let done = 0;
    for (const { id } of positions) {
      await prisma.$transaction((tx) => recomputePositionDenormalized(tx, id));
      done += 1;
      if (done % 50 === 0) {
        console.log(`  ${done}/${positions.length}`);
      }
    }
    console.log(`Done. Recomputed ${done} positions.`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
