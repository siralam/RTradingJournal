import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import {
  getOpenPositions,
  getClosedPositions,
  getAllClosedPositions,
  getPositions,
  getPositionsPaginated,
  createPosition,
  updatePosition,
  deletePosition,
  bulkDeletePositions,
  type ClosedPositionSortBy,
  type ClosedPositionSortDir,
} from '../utils/api';
import { queryKeys } from './queryKeys';

// ─── New server-aggregated reads ────────────────────────────────────────────

/** Currently-open positions, server-enriched (price, P&L, %NAV, R units). */
export function useOpenPositions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.positions.open,
    queryFn: getOpenPositions,
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Server-sorted, server-paginated closed-position list. */
export function useClosedPositions(
  sortBy: ClosedPositionSortBy | null,
  sortDir: ClosedPositionSortDir,
  page: number,
  pageSize: number,
  search?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.positions.closed(
      sortBy,
      sortDir,
      page,
      pageSize,
      search,
    ),
    queryFn: () => getClosedPositions(sortBy, sortDir, page, pageSize, search),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/**
 * The ENTIRE closed-position set (paged through server-side at the max page
 * size). The redesigned closed tab filters and sorts client-side, so it needs
 * every row up front rather than a server-sorted page.
 */
export function useAllClosedPositions(enabled = true) {
  return useQuery({
    queryKey: queryKeys.positions.closedAll,
    queryFn: getAllClosedPositions,
    enabled,
    placeholderData: keepPreviousData,
  });
}

// ─── Legacy reads (kept until Step D5 deletes consumers) ────────────────────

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
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      // New ticker → next render needs a fresh price for the live-price
      // column. Without this, a brand-new position shows "—" until the
      // background refresh tick.
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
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
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
    },
  });
}

export function useDeletePosition() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deletePosition(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}

export function useBulkDeletePositions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => bulkDeletePositions(ids),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
    },
  });
}
