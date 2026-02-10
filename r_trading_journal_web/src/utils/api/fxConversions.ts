import { FXConversion } from '../../types'
import { apiClient, PaginatedResponse } from './client'

export async function getFXConversions(): Promise<FXConversion[]> {
  const result = await apiClient<PaginatedResponse<FXConversion> | FXConversion[]>('/fx-conversions', {
    params: { page: 1, pageSize: 10000 },
  })
  return Array.isArray(result) ? result : result.data
}

export function getFXConversionsPaginated(page = 1, pageSize = 50) {
  return apiClient<PaginatedResponse<FXConversion>>('/fx-conversions', {
    params: { page, pageSize },
  })
}

export function addFXConversion(fxConversion: Omit<FXConversion, 'id' | 'createdAt'>): Promise<FXConversion> {
  return apiClient('/fx-conversions', { method: 'POST', body: fxConversion })
}

export function updateFXConversion(id: string, fxConversion: Partial<FXConversion>): Promise<FXConversion> {
  return apiClient(`/fx-conversions/${id}`, { method: 'PUT', body: fxConversion })
}

export function deleteFXConversion(id: string): Promise<any> {
  return apiClient(`/fx-conversions/${id}`, { method: 'DELETE' })
}

export function bulkDeleteFXConversions(ids: string[]): Promise<any> {
  return apiClient('/fx-conversions/bulk-delete', { method: 'POST', body: { ids } })
}
