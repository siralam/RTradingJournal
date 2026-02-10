import { apiClient, PaginatedResponse } from './client'

export async function getPositions() {
  const result = await apiClient<PaginatedResponse<any> | any[]>('/positions', {
    params: { page: 1, pageSize: 10000 },
  })
  return Array.isArray(result) ? result : result.data
}

export function getPositionsPaginated(page = 1, pageSize = 50, search?: string): Promise<PaginatedResponse<any>> {
  return apiClient('/positions', {
    params: { page, pageSize, ...(search ? { search } : {}) },
  })
}

export function createPosition(position: any): Promise<any> {
  return apiClient('/positions', { method: 'POST', body: position })
}

export function updatePosition(id: string, data: any): Promise<any> {
  return apiClient(`/positions/${id}`, { method: 'PUT', body: data })
}

export function deletePosition(id: string): Promise<void> {
  return apiClient(`/positions/${id}`, { method: 'DELETE' })
}

export function bulkDeletePositions(ids: string[]): Promise<any> {
  return apiClient('/positions/bulk-delete', { method: 'POST', body: { ids } })
}
