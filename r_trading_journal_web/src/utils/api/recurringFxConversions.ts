import { RecurringFXConversion } from '../../types';
import { apiClient } from './client';
import {
  WireRecurringFXConversion,
  parseRecurringFXConversion,
  serializeRecurringFXConversionInput,
} from './parsers';

export async function getRecurringFXConversions(): Promise<
  RecurringFXConversion[]
> {
  const raw = await apiClient<WireRecurringFXConversion[]>(
    '/recurring-fx-conversions',
  );
  return raw.map(parseRecurringFXConversion);
}

export async function addRecurringFXConversion(
  // `backfillFromStartDate` is a create-only flag (not part of the entity), so
  // it's typed explicitly here, kept out of the entity serializer, and re-added
  // to the body. Mirrors addRecurringCashflow.
  recurring: Parameters<typeof serializeRecurringFXConversionInput>[0] & {
    backfillFromStartDate?: boolean;
  },
): Promise<RecurringFXConversion> {
  const { backfillFromStartDate, ...rest } = recurring;
  const body = serializeRecurringFXConversionInput(rest);
  if (backfillFromStartDate !== undefined) {
    body.backfillFromStartDate = backfillFromStartDate;
  }
  const raw = await apiClient<WireRecurringFXConversion>(
    '/recurring-fx-conversions',
    {
      method: 'POST',
      body,
    },
  );
  return parseRecurringFXConversion(raw);
}

export async function updateRecurringFXConversion(
  id: string,
  recurring: Parameters<typeof serializeRecurringFXConversionInput>[0],
): Promise<RecurringFXConversion> {
  const raw = await apiClient<WireRecurringFXConversion>(
    `/recurring-fx-conversions/${id}`,
    {
      method: 'PUT',
      body: serializeRecurringFXConversionInput(recurring),
    },
  );
  return parseRecurringFXConversion(raw);
}

export function deleteRecurringFXConversion(id: string): Promise<unknown> {
  return apiClient(`/recurring-fx-conversions/${id}`, { method: 'DELETE' });
}

export function regenerateRecurringFXConversions(): Promise<unknown> {
  return apiClient('/recurring-fx-conversions/regenerate', { method: 'POST' });
}
