import { FXConversion } from '../../types';
import { apiClient, PaginatedResponse } from './client';
import {
  WireFXConversion,
  parseFXConversion,
  serializeFXConversionInput,
} from './parsers';

export async function getFXConversions(): Promise<FXConversion[]> {
  const result = await apiClient<
    PaginatedResponse<WireFXConversion> | WireFXConversion[]
  >('/fx-conversions', {
    params: { page: 1, pageSize: 10000 },
  });
  const raw = Array.isArray(result) ? result : result.data;
  return raw.map(parseFXConversion);
}

export async function getFXConversionsPaginated(page = 1, pageSize = 50) {
  const result = await apiClient<PaginatedResponse<WireFXConversion>>(
    '/fx-conversions',
    {
      params: { page, pageSize },
    },
  );
  return { ...result, data: result.data.map(parseFXConversion) };
}

export async function addFXConversion(
  fxConversion: Parameters<typeof serializeFXConversionInput>[0],
): Promise<FXConversion> {
  const raw = await apiClient<WireFXConversion>('/fx-conversions', {
    method: 'POST',
    body: serializeFXConversionInput(fxConversion),
  });
  return parseFXConversion(raw);
}

export async function updateFXConversion(
  id: string,
  fxConversion: Parameters<typeof serializeFXConversionInput>[0],
): Promise<FXConversion> {
  const raw = await apiClient<WireFXConversion>(`/fx-conversions/${id}`, {
    method: 'PUT',
    body: serializeFXConversionInput(fxConversion),
  });
  return parseFXConversion(raw);
}

export function deleteFXConversion(id: string): Promise<unknown> {
  return apiClient(`/fx-conversions/${id}`, { method: 'DELETE' });
}

export function bulkDeleteFXConversions(ids: string[]): Promise<unknown> {
  return apiClient('/fx-conversions/bulk-delete', {
    method: 'POST',
    body: { ids },
  });
}
