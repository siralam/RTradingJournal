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
  recurring: Parameters<typeof serializeRecurringCashflowInput>[0] & {
    backfillFromStartDate?: boolean;
  },
): Promise<RecurringCashflow> {
  const { backfillFromStartDate, ...rest } = recurring;
  const body = serializeRecurringCashflowInput(rest);
  if (backfillFromStartDate !== undefined) {
    body.backfillFromStartDate = backfillFromStartDate;
  }
  const raw = await apiClient<WireRecurringCashflow>('/recurring-cashflows', {
    method: 'POST',
    body,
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

export function deleteRecurringCashflow(id: string): Promise<unknown> {
  return apiClient(`/recurring-cashflows/${id}`, { method: 'DELETE' });
}

export function regenerateRecurringCashflows(): Promise<unknown> {
  return apiClient('/recurring-cashflows/regenerate', { method: 'POST' });
}
