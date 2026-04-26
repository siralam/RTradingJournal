import { Cashflow } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import { WireCashflow, parseCashflow, serializeCashflowInput } from './parsers';

export async function getCashflows(): Promise<Cashflow[]> {
  const result = await apiClient<
    PaginatedResponse<WireCashflow> | WireCashflow[]
  >('/cashflows', {
    params: { page: 1, pageSize: 10000 },
  });
  const raw = Array.isArray(result) ? result : result.data;
  return raw.map(parseCashflow);
}

export async function getCashflowsPaginated(page = 1, pageSize = 50) {
  const result = await apiClient<PaginatedResponse<WireCashflow>>(
    '/cashflows',
    {
      params: { page, pageSize },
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
