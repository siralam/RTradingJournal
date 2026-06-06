import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getRecurringFXConversions,
  addRecurringFXConversion,
  updateRecurringFXConversion,
  deleteRecurringFXConversion,
  regenerateRecurringFXConversions,
} from '../utils/api';
import { queryKeys } from './queryKeys';

export function useRecurringFXConversions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.recurringFxConversions.all,
    queryFn: getRecurringFXConversions,
    enabled,
  });
}

export function useAddRecurringFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recurring: Parameters<typeof addRecurringFXConversion>[0]) =>
      addRecurringFXConversion(recurring),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringFxConversions.all,
      });
      // A backfill materialises real FX conversions + moves balances, so also
      // refresh the conversion lists and portfolio metrics (mirrors recurring
      // cashflows; the regenerate hook already does this unconditionally).
      if (variables?.backfillFromStartDate) {
        queryClient.invalidateQueries({
          queryKey: queryKeys.fxConversions.all,
        });
        queryClient.invalidateQueries({
          queryKey: ['fxConversions', 'paginated'],
        });
        queryClient.invalidateQueries({
          queryKey: queryKeys.portfolio.metrics,
        });
      }
    },
  });
}

export function useUpdateRecurringFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: Parameters<typeof updateRecurringFXConversion>[1];
    }) => updateRecurringFXConversion(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringFxConversions.all,
      });
    },
  });
}

export function useDeleteRecurringFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRecurringFXConversion(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringFxConversions.all,
      });
    },
  });
}

export function useRegenerateRecurringFXConversions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => regenerateRecurringFXConversions(),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: queryKeys.recurringFxConversions.all,
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.fxConversions.all });
      queryClient.invalidateQueries({
        queryKey: ['fxConversions', 'paginated'],
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}
