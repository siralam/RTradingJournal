import { Transaction } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import {
  WireTransaction,
  parseTransaction,
  serializeTransactionInput,
} from './parsers';

// The list endpoint caps pageSize server-side (MAX_TRANSACTION_PAGE_SIZE = 200),
// so "fetch everything" pages through at the cap instead of over-fetching in one
// request (which the cap now rejects with 400).
const FETCH_ALL_PAGE_SIZE = 200;

export async function getTransactions(): Promise<Transaction[]> {
  const all: Transaction[] = [];
  let page = 1;
  for (;;) {
    const { data, pagination } = await getTransactionsPaginated({
      page,
      pageSize: FETCH_ALL_PAGE_SIZE,
    });
    all.push(...data);
    if (data.length === 0 || page >= pagination.totalPages) break;
    page += 1;
  }
  return all;
}

export type TransactionFilter = 'all' | 'buy' | 'sell' | 'dividend' | 'others';
export type TransactionSortBy = 'date';
export type TransactionSortDir = 'asc' | 'desc';

export interface TransactionsQuery {
  sortBy?: TransactionSortBy | null;
  sortDir?: TransactionSortDir;
  page?: number;
  pageSize?: number;
  search?: string;
  filter?: TransactionFilter;
  /** Half-open [dateFrom, dateTo) UTC instants (journal-tz anchored, ADR-30). */
  dateFrom?: string;
  dateTo?: string;
}

export async function getTransactionsPaginated({
  sortBy = null,
  sortDir = 'desc',
  page = 1,
  pageSize = 50,
  search,
  filter,
  dateFrom,
  dateTo,
}: TransactionsQuery = {}) {
  const result = await apiClient<PaginatedResponse<WireTransaction>>(
    '/transactions',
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
