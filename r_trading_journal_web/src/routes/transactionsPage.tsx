import { TransactionManager } from '../components/transactions/TransactionManager';
import { useOpenPositions, useTags, useUserSettings } from '../hooks';

export function TransactionsPage() {
  // Open positions feed the edit-transaction dialog's position dropdown. Adding
  // a transaction is initiated from a position (PositionList → closed-row "add
  // transaction" affordance / position detail), not from this page.
  const openPositionsQuery = useOpenPositions(true);
  const tagsQuery = useTags(true);
  const settingsQuery = useUserSettings(true);

  return (
    <TransactionManager
      positions={openPositionsQuery.data ?? []}
      tags={tagsQuery.data ?? []}
      isLoading={
        openPositionsQuery.isLoading ||
        tagsQuery.isLoading ||
        settingsQuery.isLoading
      }
    />
  );
}
