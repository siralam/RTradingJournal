import { RecurringFXConversion } from '../../types'
import { apiClient } from './client'

export function getRecurringFXConversions(): Promise<RecurringFXConversion[]> {
  return apiClient('/recurring-fx-conversions')
}

export function addRecurringFXConversion(recurring: any): Promise<any> {
  return apiClient('/recurring-fx-conversions', { method: 'POST', body: recurring })
}

export function updateRecurringFXConversion(id: string, recurring: any): Promise<any> {
  return apiClient(`/recurring-fx-conversions/${id}`, { method: 'PUT', body: recurring })
}

export function deleteRecurringFXConversion(id: string): Promise<any> {
  return apiClient(`/recurring-fx-conversions/${id}`, { method: 'DELETE' })
}

export function regenerateRecurringFXConversions(): Promise<any> {
  return apiClient('/recurring-fx-conversions/regenerate', { method: 'POST' })
}
