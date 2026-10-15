import {
  useQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import {
  getOpenPositions,
  getClosedPositions,
  getPositions,
  getPositionsPaginated,
  createPosition,
  updatePosition,
  updateManualPrice,
  deletePosition,
  bulkDeletePositions,
  type ClosedPositionsQuery,
} from '../utils/api';
import { Decimal } from '../utils/decimal';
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

/**
 * Server-sorted, server-paginated, server-FILTERED closed-position list. All of
 * search / wins-losses / date-range / tags / sort / page are query params — the server
 * does the work so the client never holds the full (potentially huge) set.
 */
export function useClosedPositions(
  query: ClosedPositionsQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.positions.closed(query),
    queryFn: () => getClosedPositions(query),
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

/**
 * Set a CUSTOM position's manual price (ADR-51). Invalidates the open list +
 * metrics (the price re-values NAV) AND the nav-history series — the server
 * evicts the reshaped historical segment, so the performance chart must
 * refetch rather than serve its cached curve.
 */
export function useUpdateManualPrice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, price }: { id: string; price: Decimal }) =>
      updateManualPrice(id, price),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
      queryClient.invalidateQueries({
        queryKey: ['portfolio', 'navHistory'],
      });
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
