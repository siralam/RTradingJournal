import { apiClientBlob } from './client';

/**
 * Data export (API_CONTRACTS.md "Export"). The page asks for CSV, one file
 * per request; the bytes are kept as they come (with the UTF-8 BOM Excel
 * needs for Chinese text).
 */

export type ExportEndpoint = 'transactions' | 'performance';

/** A record kind of the transactions export (its `types` values). */
export type ExportRecordKind = 'transactions' | 'cashflows' | 'fxConversions';

/** Query params of one CSV request. A missing value is left out of the URL. */
export interface ExportCsvParams {
  /** Transactions only: the kinds, sent as a comma list. */
  types?: readonly ExportRecordKind[];
  /** Transactions only: `'true'` puts several kinds in one file. */
  merge?: 'true';
  from?: string;
  to?: string;
}

/** `GET /export/{endpoint}?format=csv&…` as a file. */
export function getExportCsv(
  endpoint: ExportEndpoint,
  params: ExportCsvParams,
): Promise<Blob> {
  const { types, ...rest } = params;
  return apiClientBlob(`/export/${endpoint}`, {
    params: { ...rest, types: types?.join(','), format: 'csv' },
  });
}
