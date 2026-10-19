import { OpenPosition, ClosedPosition, PositionRecord } from '../../types';
import { Decimal } from '../decimal';
import { apiClient, PaginatedResponse } from './client';
import {
  WireOpenPosition,
  WireClosedPosition,
  WirePositionRecord,
  parseOpenPosition,
  parseClosedPosition,
  parsePositionRecord,
  serializePositionInput,
} from './parsers';

// ─── New endpoints (post Step C read-path split) ────────────────────────────

export type ClosedPositionSortBy =
  | 'entryDate'
  | 'lastTransactionDate'
  | 'realisedPnl';
export type ClosedPositionSortDir = 'asc' | 'desc';
export type ClosedPositionFilter = 'all' | 'wins' | 'losses';

export interface ClosedPositionsQuery {
  sortBy?: ClosedPositionSortBy | null;
  sortDir?: ClosedPositionSortDir;
  page?: number;
  pageSize?: number;
  search?: string;
  filter?: ClosedPositionFilter;
  /** Inclusive close-date bounds, ISO date (yyyy-mm-dd). */
  dateFrom?: string;
  dateTo?: string;
  /** Keep only positions carrying EVERY one of these tags (AND). */
  tagIds?: string[];
}

export async function getOpenPositions(): Promise<OpenPosition[]> {
  const raw = await apiClient<WireOpenPosition[]>('/positions/open');
  return raw.map(parseOpenPosition);
}

export async function getClosedPositions({
  sortBy = null,
  sortDir = 'desc',
  page = 1,
  pageSize = 50,
  search,
  filter,
  dateFrom,
  dateTo,
  tagIds,
}: ClosedPositionsQuery = {}): Promise<PaginatedResponse<ClosedPosition>> {
  const result = await apiClient<PaginatedResponse<WireClosedPosition>>(
    '/positions/closed',
    {
      params: {
        ...(sortBy ? { sortBy, sortDir } : {}),
        page,
        pageSize,
        ...(search ? { search } : {}),
        ...(filter && filter !== 'all' ? { filter } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
        // Sent as one comma-separated value (tag ids are UUIDs, no commas).
        ...(tagIds && tagIds.length > 0 ? { tagIds: tagIds.join(',') } : {}),
      },
    },
  );
  return { ...result, data: result.data.map(parseClosedPosition) };
}

// ─── Legacy (kept until Step D5 deletes consumers) ──────────────────────────

export async function getPositions(): Promise<PositionRecord[]> {
  const result = await apiClient<
    PaginatedResponse<WirePositionRecord> | WirePositionRecord[]
  >('/positions', {
    params: { page: 1, pageSize: 10000 },
  });
  const raw = Array.isArray(result) ? result : result.data;
  return raw.map(parsePositionRecord);
}

export async function getPositionsPaginated(
  page = 1,
  pageSize = 50,
  search?: string,
): Promise<PaginatedResponse<PositionRecord>> {
  const result = await apiClient<PaginatedResponse<WirePositionRecord>>(
    '/positions',
    {
      params: { page, pageSize, ...(search ? { search } : {}) },
    },
  );
  return { ...result, data: result.data.map(parsePositionRecord) };
}

export async function createPosition(
  position: Parameters<typeof serializePositionInput>[0],
): Promise<PositionRecord> {
  const raw = await apiClient<WirePositionRecord>('/positions', {
    method: 'POST',
    body: serializePositionInput(position),
  });
  return parsePositionRecord(raw);
}

export async function updatePosition(
  id: string,
  data: Parameters<typeof serializePositionInput>[0],
): Promise<PositionRecord> {
  const raw = await apiClient<WirePositionRecord>(`/positions/${id}`, {
    method: 'PUT',
    body: serializePositionInput(data),
  });
  return parsePositionRecord(raw);
}

/**
 * Set a CUSTOM position's manual price (ADR-51). Dedicated endpoint — the
 * server stamps `manualPriceUpdatedAt` and evicts the reshaped historical NAV
 * segment in the same transaction. Never part of the generic update.
 */
export async function updateManualPrice(
  id: string,
  price: Decimal,
): Promise<PositionRecord> {
  const raw = await apiClient<WirePositionRecord>(
    `/positions/${id}/manual-price`,
    {
      method: 'PATCH',
      body: { price: price.toFixed() },
    },
  );
  return parsePositionRecord(raw);
}

export function deletePosition(id: string): Promise<void> {
  return apiClient(`/positions/${id}`, { method: 'DELETE' });
}

export function bulkDeletePositions(ids: string[]): Promise<unknown> {
  return apiClient('/positions/bulk-delete', { method: 'POST', body: { ids } });
}

/**
 * DEV-ONLY: wipe every position and its transactions for the account, backing
 * the Developer Tools "nuke" widget. Reverses Balance impact + evicts NAV (a
 * soft-delete under the hood). The backend endpoint returns 404 in production.
 */
export function nukeAllPositions(): Promise<{ deleted: number }> {
  return apiClient('/positions/debug/nuke-all', { method: 'POST' });
}
