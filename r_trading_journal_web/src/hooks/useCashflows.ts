import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import {
  getCashflows,
  getCashflowsPaginated,
  addCashflow,
  updateCashflow,
  deleteCashflow,
  bulkDeleteCashflows,
  type CashflowsQuery,
} from '../utils/api';
import type { Cashflow } from '../types';
import { queryKeys } from './queryKeys';

export function useCashflows(enabled = true) {
  return useQuery({
    queryKey: queryKeys.cashflows.all,
    queryFn: getCashflows,
    enabled,
  });
}

export function useCashflowsPaginated(query: CashflowsQuery, enabled = true) {
  return useQuery({
    queryKey: queryKeys.cashflows.paginated(query),
    queryFn: () => getCashflowsPaginated(query),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useAddCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (cashflow: Omit<Cashflow, 'id' | 'createdAt'>) =>
      addCashflow(cashflow),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
      queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
      // Cashflow mutations move cashBalance and (for PROFIT / COST)
      // totalPnl — both flow into NAV. Invalidate metrics.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useUpdateCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Cashflow> }) =>
      updateCashflow(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
      queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
      // Cashflow mutations move cashBalance and (for PROFIT / COST)
      // totalPnl — both flow into NAV. Invalidate metrics.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useDeleteCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteCashflow(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
      queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
      // Cashflow mutations move cashBalance and (for PROFIT / COST)
      // totalPnl — both flow into NAV. Invalidate metrics.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useBulkDeleteCashflows() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeleteCashflows(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
      queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
      // Cashflow mutations move cashBalance and (for PROFIT / COST)
      // totalPnl — both flow into NAV. Invalidate metrics.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}
