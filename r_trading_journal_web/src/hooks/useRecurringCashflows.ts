import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getRecurringCashflows,
  addRecurringCashflow,
  updateRecurringCashflow,
  deleteRecurringCashflow,
  regenerateRecurringCashflows,
} from '../utils/api';
import { queryKeys } from './queryKeys';

export function useRecurringCashflows(enabled = true) {
  return useQuery({
    queryKey: queryKeys.recurringCashflows.all,
    queryFn: getRecurringCashflows,
    enabled,
  });
}

export function useAddRecurringCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recurring: Parameters<typeof addRecurringCashflow>[0]) =>
      addRecurringCashflow(recurring),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringCashflows.all,
      });
      if (variables?.backfillFromStartDate) {
        queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
        queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
        queryClient.invalidateQueries({
          queryKey: queryKeys.portfolio.metrics,
        });
      }
    },
  });
}

export function useUpdateRecurringCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: Parameters<typeof updateRecurringCashflow>[1];
    }) => updateRecurringCashflow(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringCashflows.all,
      });
    },
  });
}

export function useDeleteRecurringCashflow() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRecurringCashflow(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringCashflows.all,
      });
    },
  });
}

export function useRegenerateRecurringCashflows() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => regenerateRecurringCashflows(),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringCashflows.all,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
      queryClient.invalidateQueries({ queryKey: ['cashflows', 'paginated'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}
