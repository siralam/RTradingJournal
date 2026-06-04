import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import {
  getTransactions,
  getTransactionsPaginated,
  getTransactionsByPosition,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  bulkDeleteTransactions,
  type TransactionsQuery,
} from '../utils/api';
import { queryKeys } from './queryKeys';

export function useTransactions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.transactions.all,
    queryFn: getTransactions,
    enabled,
  });
}

export function useTransactionsPaginated(
  query: TransactionsQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.transactions.paginated(query),
    queryFn: () => getTransactionsPaginated(query),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useTransactionsByPosition(positionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.transactions.byPosition(positionId),
    queryFn: () => getTransactionsByPosition(positionId),
    enabled: enabled && !!positionId,
  });
}

function invalidateAfterTransactionMutation(
  queryClient: ReturnType<typeof useQueryClient>,
) {
  queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
  queryClient.invalidateQueries({ queryKey: ['transactions', 'paginated'] });
  // Invalidate all byPosition caches — the positionId isn't always known at
  // call-site, and prefix matching covers every open position detail panel.
  queryClient.invalidateQueries({
    queryKey: ['transactions', 'byPosition'],
  });
  // A txn mutation changes position quantity / avgEntry / realisedPnl,
  // and therefore NAV / cashBalance / totalPnl. Invalidate the
  // server-aggregated reads so the dashboard + positions tabs refresh.
  queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
  queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
}

export function useAddTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    // Input is the serializer's shape (currency / assetName are read-only,
    // server-resolved fields — never part of a write payload).
    mutationFn: (transaction: Parameters<typeof addTransaction>[0]) =>
      addTransaction(transaction),
    onSuccess: () => invalidateAfterTransactionMutation(queryClient),
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: Parameters<typeof updateTransaction>[1];
    }) => updateTransaction(id, data),
    onSuccess: () => invalidateAfterTransactionMutation(queryClient),
  });
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTransaction(id),
    onSuccess: () => invalidateAfterTransactionMutation(queryClient),
  });
}

export function useBulkDeleteTransactions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeleteTransactions(ids),
    onSuccess: () => invalidateAfterTransactionMutation(queryClient),
  });
}
