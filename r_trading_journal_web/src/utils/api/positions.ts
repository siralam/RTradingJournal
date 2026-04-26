import { PositionRecord } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import {
  WirePositionRecord,
  parsePositionRecord,
  serializePositionInput,
} from './parsers';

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

export async function createPosition(position: any): Promise<PositionRecord> {
  const raw = await apiClient<WirePositionRecord>('/positions', {
    method: 'POST',
    body: serializePositionInput(position),
  });
  return parsePositionRecord(raw);
}

export async function updatePosition(
  id: string,
  data: any,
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

export function bulkDeletePositions(ids: string[]): Promise<any> {
  return apiClient('/positions/bulk-delete', { method: 'POST', body: { ids } });
}
