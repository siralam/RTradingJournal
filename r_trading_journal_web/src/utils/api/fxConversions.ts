import { FXConversion } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import {
  WireFXConversion,
  parseFXConversion,
  serializeFXConversionInput,
} from './parsers';

// The list endpoint caps pageSize server-side (MAX_FX_CONVERSION_PAGE_SIZE =
// 200), so "fetch everything" pages through at the cap instead of over-fetching
// in one request (which the cap now rejects with 400).
const FETCH_ALL_PAGE_SIZE = 200;

export async function getFXConversions(): Promise<FXConversion[]> {
  const all: FXConversion[] = [];
  let page = 1;
  for (;;) {
    const { data, pagination } = await getFXConversionsPaginated({
      page,
      pageSize: FETCH_ALL_PAGE_SIZE,
    });
    all.push(...data);
    if (data.length === 0 || page >= pagination.totalPages) break;
    page += 1;
  }
  return all;
}

export type FXConversionSortBy = 'date';
export type FXConversionSortDir = 'asc' | 'desc';

export interface FXConversionsQuery {
  sortBy?: FXConversionSortBy | null;
  sortDir?: FXConversionSortDir;
  page?: number;
  pageSize?: number;
  search?: string;
  /** Currency filter — matches rows whose fromCurrency OR toCurrency equals it. */
  currency?: string;
  /** Half-open [dateFrom, dateTo) UTC instants (journal-tz anchored, ADR-30). */
  dateFrom?: string;
  dateTo?: string;
}

export async function getFXConversionsPaginated({
  sortBy = null,
  sortDir = 'desc',
  page = 1,
  pageSize = 50,
  search,
  currency,
  dateFrom,
  dateTo,
}: FXConversionsQuery = {}) {
  const result = await apiClient<PaginatedResponse<WireFXConversion>>(
    '/fx-conversions',
    {
      params: {
        ...(sortBy ? { sortBy, sortDir } : {}),
        page,
        pageSize,
        ...(search ? { search } : {}),
        ...(currency ? { currency } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      },
    },
  );
  return { ...result, data: result.data.map(parseFXConversion) };
}

export async function addFXConversion(
  fxConversion: Parameters<typeof serializeFXConversionInput>[0],
): Promise<FXConversion> {
  const raw = await apiClient<WireFXConversion>('/fx-conversions', {
    method: 'POST',
    body: serializeFXConversionInput(fxConversion),
  });
  return parseFXConversion(raw);
}

export async function updateFXConversion(
  id: string,
  fxConversion: Parameters<typeof serializeFXConversionInput>[0],
): Promise<FXConversion> {
  const raw = await apiClient<WireFXConversion>(`/fx-conversions/${id}`, {
    method: 'PUT',
    body: serializeFXConversionInput(fxConversion),
  });
  return parseFXConversion(raw);
}

export function deleteFXConversion(id: string): Promise<unknown> {
  return apiClient(`/fx-conversions/${id}`, { method: 'DELETE' });
}

export function bulkDeleteFXConversions(ids: string[]): Promise<unknown> {
  return apiClient('/fx-conversions/bulk-delete', {
    method: 'POST',
    body: { ids },
  });
}
