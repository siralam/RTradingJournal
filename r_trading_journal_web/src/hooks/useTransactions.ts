import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getTransactions,
  getTransactionsPaginated,
  getTransactionsByPosition,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  bulkDeleteTransactions,
} from '../utils/api';
import type { Transaction } from '../types';
import { queryKeys } from './queryKeys';

export function useTransactions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.transactions.all,
    queryFn: getTransactions,
    enabled,
  });
}

export function useTransactionsPaginated(
  page: number,
  pageSize: number,
  search?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.transactions.paginated(page, pageSize, search),
    queryFn: () => getTransactionsPaginated(page, pageSize, search),
    enabled,
  });
}

export function useTransactionsByPosition(
  positionId: string,
  enabled = true,
) {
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
    mutationFn: (transaction: Omit<Transaction, 'id' | 'createdAt'>) =>
      addTransaction(transaction),
    onSuccess: () => invalidateAfterTransactionMutation(queryClient),
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Transaction> }) =>
      updateTransaction(id, data),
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
