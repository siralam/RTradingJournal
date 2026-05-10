import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getTransactions,
  getTransactionsPaginated,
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

export function useAddTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (transaction: Omit<Transaction, 'id' | 'createdAt'>) =>
      addTransaction(transaction),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({
        queryKey: ['transactions', 'paginated'],
      });
      // A txn mutation changes position quantity / avgEntry / realisedPnl,
      // and therefore NAV / cashBalance / totalPnl. Invalidate the
      // server-aggregated reads so the dashboard + positions tabs refresh.
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Transaction> }) =>
      updateTransaction(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({
        queryKey: ['transactions', 'paginated'],
      });
      // A txn mutation changes position quantity / avgEntry / realisedPnl,
      // and therefore NAV / cashBalance / totalPnl. Invalidate the
      // server-aggregated reads so the dashboard + positions tabs refresh.
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteTransaction(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({
        queryKey: ['transactions', 'paginated'],
      });
      // A txn mutation changes position quantity / avgEntry / realisedPnl,
      // and therefore NAV / cashBalance / totalPnl. Invalidate the
      // server-aggregated reads so the dashboard + positions tabs refresh.
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}

export function useBulkDeleteTransactions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeleteTransactions(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({
        queryKey: ['transactions', 'paginated'],
      });
      // A txn mutation changes position quantity / avgEntry / realisedPnl,
      // and therefore NAV / cashBalance / totalPnl. Invalidate the
      // server-aggregated reads so the dashboard + positions tabs refresh.
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}
