import { Transaction } from '../../types'
import { apiClient, PaginatedResponse } from './client'

export async function getTransactions(): Promise<Transaction[]> {
  const result = await apiClient<PaginatedResponse<Transaction> | Transaction[]>('/transactions', {
    params: { page: 1, pageSize: 10000 },
  })
  return Array.isArray(result) ? result : result.data
}

export function getTransactionsPaginated(page = 1, pageSize = 50, search?: string) {
  return apiClient<PaginatedResponse<Transaction>>('/transactions', {
    params: { page, pageSize, ...(search ? { search } : {}) },
  })
}

export function addTransaction(transaction: Omit<Transaction, 'id' | 'createdAt'>): Promise<Transaction> {
  return apiClient('/transactions', { method: 'POST', body: transaction })
}

export function updateTransaction(id: string, transaction: Partial<Transaction>): Promise<Transaction> {
  return apiClient(`/transactions/${id}`, { method: 'PUT', body: transaction })
}

export function deleteTransaction(id: string): Promise<void> {
  return apiClient(`/transactions/${id}`, { method: 'DELETE' })
}

export function bulkDeleteTransactions(ids: string[]): Promise<any> {
  return apiClient('/transactions/bulk-delete', { method: 'POST', body: { ids } })
}
