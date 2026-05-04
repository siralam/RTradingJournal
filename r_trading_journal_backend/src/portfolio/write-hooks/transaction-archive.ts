import { Position, Prisma, Transaction } from '@prisma/client';
import { reverseTransactionFromBalance } from './balance-hooks';

/**
 * Soft-delete one or more transactions and reverse their Balance impact in
 * the same `$transaction`. Single source of truth for txn archival — used
 * by:
 *   - `TransactionsService.delete` / `bulkDelete` (user archives a single
 *     transaction or a small batch).
 *   - `PositionsService.delete` (cascade-archive: when a position is
 *     archived, all its live transactions are archived in the same TX).
 *
 * Caller is responsible for calling `recomputePositionDenormalized` for
 * each affected position **after** this returns. Centralising the recompute
 * outside this helper means callers that operate on multiple positions
 * (e.g. `bulkDelete`) can recompute each position exactly once even when
 * archiving many txns spread across them.
 *
 * Pre-condition: every txn in `transactions` belongs to `position`.
 */
export async function archiveTransactionsForPosition(
  tx: Prisma.TransactionClient,
  position: Position,
  transactions: Transaction[],
): Promise<void> {
  // Idempotency guard: filter out anything already archived. The contract is
  // "live txns only", but enforcing it here means a caller passing the same
  // batch twice (e.g. retry, double-call from a buggy hook) cannot
  // double-reverse the Balance. Without this filter, Balance corruption is
  // a single mistaken call away.
  const live = transactions.filter((t) => t.deletedAt === null);
  if (live.length === 0) return;

  for (const t of live) {
    await reverseTransactionFromBalance(tx, {
      ...t,
      portfolioId: position.portfolioId,
      currency: position.currency,
    });
  }

  await tx.transaction.updateMany({
    where: { id: { in: live.map((t) => t.id) } },
    data: { deletedAt: new Date() },
  });
}
