import { Prisma } from '@prisma/client';
import {
  applyEventToPnl,
  deriveLifetimeAggregates,
  emptyAccumulator,
} from '../calculators/pnl-calculator';
import {
  toCalcTransaction,
  toCalcSplit,
  mergeEvents,
} from '../adapters/prisma-to-calc';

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
 * Split-aware (design §6.2): the replay folds the *merge* of the position's
 * transactions and its ticker's corporate-action SPLITs, not transactions
 * alone. Splits only exist for STOCK positions; the ticker key matches the
 * one the backfiller writes (`canonicalSymbol ?? ticker`).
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

  // Splits only apply to STOCK positions. Match the corporate-action ticker
  // the backfiller writes under: canonicalSymbol when present, else ticker.
  const splits =
    position.assetType === 'STOCK'
      ? await tx.corporateAction.findMany({
          where: {
            ticker: position.canonicalSymbol ?? position.ticker,
            type: 'SPLIT',
          },
        })
      : [];

  const events = mergeEvents(
    txns.map(toCalcTransaction),
    splits.map(toCalcSplit),
  );
  const acc = events.reduce(
    (a, ev) => applyEventToPnl(a, ev),
    emptyAccumulator(position.ticker, position.assetType),
  );

  const isOpen = !acc.quantity.isZero();
  const averageEntryPrice = isOpen ? acc.totalCost.div(acc.quantity) : ZERO;
  const lastTransactionDate =
    txns.length > 0 ? txns[txns.length - 1].date : null;
  // Lifetime VWAP aggregates for the closed-position view. Null (never 0) when
  // the corresponding legs never occurred.
  const { avgEntryPrice, avgExitPrice, openedQuantity } =
    deriveLifetimeAggregates(acc);

  await tx.position.update({
    where: { id: positionId },
    data: {
      currentQuantity: acc.quantity,
      averageEntryPrice,
      realisedPnl: acc.realisedPnl,
      lastTransactionDate,
      lifetimeAvgEntryPrice: avgEntryPrice,
      lifetimeAvgExitPrice: avgExitPrice,
      openedQuantity,
    },
  });
}
