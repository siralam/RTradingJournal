import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getFXConversions,
  getFXConversionsPaginated,
  addFXConversion,
  updateFXConversion,
  deleteFXConversion,
  bulkDeleteFXConversions,
} from '../utils/api';
import type { FXConversion } from '../types';
import { queryKeys } from './queryKeys';

export function useFXConversions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.fxConversions.all,
    queryFn: getFXConversions,
    enabled,
  });
}

export function useFXConversionsPaginated(
  page: number,
  pageSize: number,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.fxConversions.paginated(page, pageSize),
    queryFn: () => getFXConversionsPaginated(page, pageSize),
    enabled,
  });
}

export function useAddFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fxConversion: Omit<FXConversion, 'id' | 'createdAt'>) =>
      addFXConversion(fxConversion),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.fxConversions.all });
      queryClient.invalidateQueries({
        queryKey: ['fxConversions', 'paginated'],
      });
      // FX conversions move balances across currencies → NAV in base
      // currency may shift even though no individual amount changed.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useUpdateFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<FXConversion> }) =>
      updateFXConversion(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.fxConversions.all });
      queryClient.invalidateQueries({
        queryKey: ['fxConversions', 'paginated'],
      });
      // FX conversions move balances across currencies → NAV in base
      // currency may shift even though no individual amount changed.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useDeleteFXConversion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteFXConversion(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.fxConversions.all });
      queryClient.invalidateQueries({
        queryKey: ['fxConversions', 'paginated'],
      });
      // FX conversions move balances across currencies → NAV in base
      // currency may shift even though no individual amount changed.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useBulkDeleteFXConversions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeleteFXConversions(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.fxConversions.all });
      queryClient.invalidateQueries({
        queryKey: ['fxConversions', 'paginated'],
      });
      // FX conversions move balances across currencies → NAV in base
      // currency may shift even though no individual amount changed.
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}
