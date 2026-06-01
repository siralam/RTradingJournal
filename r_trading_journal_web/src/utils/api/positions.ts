import { OpenPosition, ClosedPosition, PositionRecord } from '../../types';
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

export async function getOpenPositions(): Promise<OpenPosition[]> {
  const raw = await apiClient<WireOpenPosition[]>('/positions/open');
  return raw.map(parseOpenPosition);
}

export async function getClosedPositions(
  sortBy: ClosedPositionSortBy | null = null,
  sortDir: ClosedPositionSortDir = 'desc',
  page = 1,
  pageSize = 50,
  search?: string,
): Promise<PaginatedResponse<ClosedPosition>> {
  const result = await apiClient<PaginatedResponse<WireClosedPosition>>(
    '/positions/closed',
    {
      params: {
        ...(sortBy ? { sortBy, sortDir } : {}),
        page,
        pageSize,
        ...(search ? { search } : {}),
      },
    },
  );
  return { ...result, data: result.data.map(parseClosedPosition) };
}

// Mirrors the backend's MAX_CLOSED_POSITION_PAGE_SIZE — the server REJECTS
// (400) a larger pageSize, so we page at the cap rather than asking for "all".
const CLOSED_PAGE_FETCH_SIZE = 200;

/**
 * Fetch the ENTIRE closed-position set (the redesigned closed tab filters and
 * sorts everything client-side). Pages through at the server's max page size so
 * nothing is silently truncated. Unsorted / unsearched — the client owns both.
 */
export async function getAllClosedPositions(): Promise<ClosedPosition[]> {
  const first = await getClosedPositions(
    null,
    'desc',
    1,
    CLOSED_PAGE_FETCH_SIZE,
  );
  const all = [...first.data];
  for (let page = 2; page <= first.pagination.totalPages; page++) {
    const next = await getClosedPositions(
      null,
      'desc',
      page,
      CLOSED_PAGE_FETCH_SIZE,
    );
    all.push(...next.data);
  }
  return all;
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

export function deletePosition(id: string): Promise<void> {
  return apiClient(`/positions/${id}`, { method: 'DELETE' });
}

export function bulkDeletePositions(ids: string[]): Promise<unknown> {
  return apiClient('/positions/bulk-delete', { method: 'POST', body: { ids } });
}
