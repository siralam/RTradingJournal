import type { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../hooks';

/**
 * Refresh every cache a committed import touched (positions, transactions,
 * balances/NAV + the equity curve, the header bell). Shared by both import
 * routes — the CSV flow (`ImportPage`) and the AI flow (`AiImportChat`) — so a
 * committed import lands consistently regardless of which route created it.
 */
export function invalidateAfterImport(
  queryClient: ReturnType<typeof useQueryClient>,
): void {
  queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
  queryClient.invalidateQueries({ queryKey: ['transactions', 'paginated'] });
  queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
  queryClient.invalidateQueries({ queryKey: ['portfolio', 'navHistory'] });
  queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
}
