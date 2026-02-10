import { apiClient } from './client'

export function getRecurringCashflows(): Promise<any[]> {
  return apiClient('/recurring-cashflows')
}

export function addRecurringCashflow(recurring: any): Promise<any> {
  return apiClient('/recurring-cashflows', { method: 'POST', body: recurring })
}

export function updateRecurringCashflow(id: string, recurring: any): Promise<any> {
  return apiClient(`/recurring-cashflows/${id}`, { method: 'PUT', body: recurring })
}

export function deleteRecurringCashflow(id: string): Promise<any> {
  return apiClient(`/recurring-cashflows/${id}`, { method: 'DELETE' })
}

export function regenerateRecurringCashflows(): Promise<any> {
  return apiClient('/recurring-cashflows/regenerate', { method: 'POST' })
}
