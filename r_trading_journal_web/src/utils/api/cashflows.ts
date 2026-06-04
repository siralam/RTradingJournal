import { Cashflow } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import { WireCashflow, parseCashflow, serializeCashflowInput } from './parsers';

// The list endpoint caps pageSize server-side (MAX_CASHFLOW_PAGE_SIZE = 200),
// so "fetch everything" pages through at the cap instead of over-fetching in one
// request (which the cap now rejects with 400).
const FETCH_ALL_PAGE_SIZE = 200;

export async function getCashflows(): Promise<Cashflow[]> {
  const all: Cashflow[] = [];
  let page = 1;
  for (;;) {
    const { data, pagination } = await getCashflowsPaginated({
      page,
      pageSize: FETCH_ALL_PAGE_SIZE,
    });
    all.push(...data);
    if (data.length === 0 || page >= pagination.totalPages) break;
    page += 1;
  }
  return all;
}

export type CashflowFilter =
  | 'all'
  | 'deposit'
  | 'withdrawal'
  | 'cost'
  | 'profit';
export type CashflowSortBy = 'date';
export type CashflowSortDir = 'asc' | 'desc';

export interface CashflowsQuery {
  sortBy?: CashflowSortBy | null;
  sortDir?: CashflowSortDir;
  page?: number;
  pageSize?: number;
  search?: string;
  filter?: CashflowFilter;
  /** Half-open [dateFrom, dateTo) UTC instants (journal-tz anchored, ADR-30). */
  dateFrom?: string;
  dateTo?: string;
}

export async function getCashflowsPaginated({
  sortBy = null,
  sortDir = 'desc',
  page = 1,
  pageSize = 50,
  search,
  filter,
  dateFrom,
  dateTo,
}: CashflowsQuery = {}) {
  const result = await apiClient<PaginatedResponse<WireCashflow>>(
    '/cashflows',
    {
      params: {
        ...(sortBy ? { sortBy, sortDir } : {}),
        page,
        pageSize,
        ...(search ? { search } : {}),
        ...(filter && filter !== 'all' ? { filter } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
      },
    },
  );
  return { ...result, data: result.data.map(parseCashflow) };
}

export async function addCashflow(
  cashflow: Parameters<typeof serializeCashflowInput>[0],
): Promise<Cashflow> {
  const raw = await apiClient<WireCashflow>('/cashflows', {
    method: 'POST',
    body: serializeCashflowInput(cashflow),
  });
  return parseCashflow(raw);
}

export async function updateCashflow(
  id: string,
  cashflow: Parameters<typeof serializeCashflowInput>[0],
): Promise<Cashflow> {
  const raw = await apiClient<WireCashflow>(`/cashflows/${id}`, {
    method: 'PUT',
    body: serializeCashflowInput(cashflow),
  });
  return parseCashflow(raw);
}

export function deleteCashflow(id: string): Promise<unknown> {
  return apiClient(`/cashflows/${id}`, { method: 'DELETE' });
}

export function bulkDeleteCashflows(ids: string[]): Promise<unknown> {
  return apiClient('/cashflows/bulk-delete', { method: 'POST', body: { ids } });
}
