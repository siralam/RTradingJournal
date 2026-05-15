import { Transaction } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import {
  WireTransaction,
  parseTransaction,
  serializeTransactionInput,
} from './parsers';

export async function getTransactions(): Promise<Transaction[]> {
  const result = await apiClient<
    PaginatedResponse<WireTransaction> | WireTransaction[]
  >('/transactions', {
    params: { page: 1, pageSize: 10000 },
  });
  const raw = Array.isArray(result) ? result : result.data;
  return raw.map(parseTransaction);
}

export async function getTransactionsPaginated(
  page = 1,
  pageSize = 50,
  search?: string,
) {
  const result = await apiClient<PaginatedResponse<WireTransaction>>(
    '/transactions',
    {
      params: { page, pageSize, ...(search ? { search } : {}) },
    },
  );
  return { ...result, data: result.data.map(parseTransaction) };
}

export async function getTransactionsByPosition(
  positionId: string,
): Promise<Transaction[]> {
  const raw = await apiClient<WireTransaction[]>(
    `/transactions/by-position/${positionId}`,
  );
  return raw.map(parseTransaction);
}

export async function addTransaction(
  transaction: Parameters<typeof serializeTransactionInput>[0],
): Promise<Transaction> {
  const raw = await apiClient<WireTransaction>('/transactions', {
    method: 'POST',
    body: serializeTransactionInput(transaction),
  });
  return parseTransaction(raw);
}

export async function updateTransaction(
  id: string,
  transaction: Parameters<typeof serializeTransactionInput>[0],
): Promise<Transaction> {
  const raw = await apiClient<WireTransaction>(`/transactions/${id}`, {
    method: 'PUT',
    body: serializeTransactionInput(transaction),
  });
  return parseTransaction(raw);
}

export function deleteTransaction(id: string): Promise<void> {
  return apiClient(`/transactions/${id}`, { method: 'DELETE' });
}

export function bulkDeleteTransactions(ids: string[]): Promise<unknown> {
  return apiClient('/transactions/bulk-delete', {
    method: 'POST',
    body: { ids },
  });
}
