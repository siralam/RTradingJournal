import { Cashflow } from '../../types'
import { apiClient, PaginatedResponse } from './client'

export async function getCashflows(): Promise<Cashflow[]> {
  const result = await apiClient<PaginatedResponse<Cashflow> | Cashflow[]>('/cashflows', {
    params: { page: 1, pageSize: 10000 },
  })
  return Array.isArray(result) ? result : result.data
}

export function getCashflowsPaginated(page = 1, pageSize = 50) {
  return apiClient<PaginatedResponse<Cashflow>>('/cashflows', {
    params: { page, pageSize },
  })
}

export function addCashflow(cashflow: Omit<Cashflow, 'id' | 'createdAt'>): Promise<Cashflow> {
  return apiClient('/cashflows', { method: 'POST', body: cashflow })
}

export function updateCashflow(id: string, cashflow: Partial<Cashflow>): Promise<Cashflow> {
  return apiClient(`/cashflows/${id}`, { method: 'PUT', body: cashflow })
}

export function deleteCashflow(id: string): Promise<any> {
  return apiClient(`/cashflows/${id}`, { method: 'DELETE' })
}

export function bulkDeleteCashflows(ids: string[]): Promise<any> {
  return apiClient('/cashflows/bulk-delete', { method: 'POST', body: { ids } })
}
