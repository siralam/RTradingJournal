import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getPositions,
  getPositionsPaginated,
  createPosition,
  updatePosition,
  deletePosition,
  bulkDeletePositions,
} from '../utils/api';
import { queryKeys } from './queryKeys';

export function usePositionRecords(enabled = true) {
  return useQuery({
    queryKey: queryKeys.positions.all,
    queryFn: getPositions,
    enabled,
  });
}

export function usePositionsPaginated(
  page: number,
  pageSize: number,
  search?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.positions.paginated(page, pageSize, search),
    queryFn: () => getPositionsPaginated(page, pageSize, search),
    enabled,
  });
}

export function useCreatePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (position: Parameters<typeof createPosition>[0]) =>
      createPosition(position),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: ['positions', 'paginated'] });
    },
  });
}

export function useUpdatePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: Parameters<typeof updatePosition>[1];
    }) => updatePosition(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: ['positions', 'paginated'] });
    },
  });
}

export function useDeletePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deletePosition(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: ['positions', 'paginated'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}

export function useBulkDeletePositions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeletePositions(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: ['positions', 'paginated'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}
