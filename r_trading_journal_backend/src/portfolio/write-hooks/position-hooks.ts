import { Prisma } from '@prisma/client';
import {
  applyTransactionToPnl,
  emptyAccumulator,
} from '../calculators/pnl-calculator';
import { AssetType } from '../calculators/types';
import { toCalcTransaction } from '../adapters/prisma-to-calc';

/**
 * Position write hooks. Recomputes denormalized columns on a `Position` row
 * by replaying its full transaction history through the pnl-calculator
 * accumulator.
 *
 * Why replay over delta: the accumulator is path-dependent — a SELL's
 * realisedPnl depends on the avgEntry at that moment, which depends on
 * every prior trade. Reversing requires reconstructing historical state.
 * At ≤50 txns/position × microseconds per multiplication the cost is
 * invisible (see spec §write-path-contract).
 *
 * Caller composes this into the same `prisma.$transaction` as the
 * originating Transaction mutation.
 */

type Tx = Prisma.TransactionClient;

const ZERO = new Prisma.Decimal(0);

export async function recomputePositionDenormalized(
  tx: Tx,
  positionId: string,
): Promise<void> {
  const [position, txns] = await Promise.all([
    tx.position.findUniqueOrThrow({ where: { id: positionId } }),
    // Filter `deletedAt: null` so archived transactions do not contribute to
    // current Position state. Per CLAUDE.md §12, archived rows stay for audit
    // but must not influence live aggregates.
    tx.transaction.findMany({
      where: { positionId, deletedAt: null },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);

  const acc = txns.reduce(
    (a, t) => applyTransactionToPnl(a, toCalcTransaction(t)),
    emptyAccumulator(position.ticker, position.assetType as AssetType),
  );

  const isOpen = !acc.quantity.isZero();
  const averageEntryPrice = isOpen ? acc.totalCost.div(acc.quantity) : ZERO;
  const lastTransactionDate =
    txns.length > 0 ? txns[txns.length - 1].date : null;

  await tx.position.update({
    where: { id: positionId },
    data: {
      currentQuantity: acc.quantity,
      averageEntryPrice,
      realisedPnl: acc.realisedPnl,
      lastTransactionDate,
    },
  });
}
