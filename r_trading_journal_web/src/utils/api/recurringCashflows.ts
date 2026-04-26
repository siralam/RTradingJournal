import { RecurringCashflow } from '../../types';
import { apiClient } from './client';
import {
  WireRecurringCashflow,
  parseRecurringCashflow,
  serializeRecurringCashflowInput,
} from './parsers';

export async function getRecurringCashflows(): Promise<RecurringCashflow[]> {
  const raw = await apiClient<WireRecurringCashflow[]>('/recurring-cashflows');
  return raw.map(parseRecurringCashflow);
}

export async function addRecurringCashflow(
  recurring: Parameters<typeof serializeRecurringCashflowInput>[0],
): Promise<RecurringCashflow> {
  const raw = await apiClient<WireRecurringCashflow>('/recurring-cashflows', {
    method: 'POST',
    body: serializeRecurringCashflowInput(recurring),
  });
  return parseRecurringCashflow(raw);
}

export async function updateRecurringCashflow(
  id: string,
  recurring: Parameters<typeof serializeRecurringCashflowInput>[0],
): Promise<RecurringCashflow> {
  const raw = await apiClient<WireRecurringCashflow>(
    `/recurring-cashflows/${id}`,
    {
      method: 'PUT',
      body: serializeRecurringCashflowInput(recurring),
    },
  );
  return parseRecurringCashflow(raw);
}

export function deleteRecurringCashflow(id: string): Promise<any> {
  return apiClient(`/recurring-cashflows/${id}`, { method: 'DELETE' });
}

export function regenerateRecurringCashflows(): Promise<any> {
  return apiClient('/recurring-cashflows/regenerate', { method: 'POST' });
}
