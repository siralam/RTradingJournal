import { exportFileName, exportZipName, type ExportFileKey } from '@rtj/shared';
import {
  getExportCsv,
  type ExportCsvParams,
  type ExportEndpoint,
  type ExportRecordKind,
} from '../../utils/api';
import type { ExportWindow } from './exportWindows';

export type { ExportRecordKind };

/** The kinds in the order the page lists them (and the files are made). */
export const EXPORT_RECORD_KINDS: readonly ExportRecordKind[] = [
  'transactions',
  'cashflows',
  'fxConversions',
];

/** What the user picked on the page. A `null` part is switched off. */
export interface ExportSelection {
  transactions: {
    kinds: readonly ExportRecordKind[];
    merge: boolean;
    window: ExportWindow;
  } | null;
  performance: { window: ExportWindow } | null;
}

/** One CSV file: one request to the server. */
export interface ExportFileRequest {
  key: ExportFileKey;
  endpoint: ExportEndpoint;
  params: ExportCsvParams;
}

const windowParams = (w: ExportWindow): ExportCsvParams => ({
  from: w.from ?? undefined,
  to: w.to ?? undefined,
});

/**
 * The files an export makes, one request each. Several record kinds give one
 * file per kind, or one merged file. `merge` is only sent with two or more
 * kinds: the server's merged file has an extra `recordType` column, which a
 * single kind does not need.
 */
export function planExportFiles(
  selection: ExportSelection,
): ExportFileRequest[] {
  const files: ExportFileRequest[] = [];
  const tx = selection.transactions;
  if (tx && tx.kinds.length > 0) {
    const kinds = EXPORT_RECORD_KINDS.filter((k) => tx.kinds.includes(k));
    const base = windowParams(tx.window);
    if (tx.merge && kinds.length > 1) {
      files.push({
        key: 'merged',
        endpoint: 'transactions',
        params: { ...base, types: kinds, merge: 'true' },
      });
    } else {
      for (const kind of kinds) {
        files.push({
          key: kind,
          endpoint: 'transactions',
          params: { ...base, types: [kind] },
        });
      }
    }
  }
  if (selection.performance) {
    files.push({
      key: 'performance',
      endpoint: 'performance',
      params: windowParams(selection.performance.window),
    });
  }
  return files;
}

/** The name of what the user gets: the one CSV, or the ZIP of several. */
export function exportOutputName(
  files: readonly ExportFileRequest[],
  stamp: string,
): string | null {
  if (files.length === 0) return null;
  if (files.length === 1) return exportFileName(files[0].key, stamp);
  return exportZipName(stamp);
}

/**
 * Fetch every file and return what to save: the one CSV as it came, or a ZIP
 * of all of them. The files are fetched one after another, which is lighter
 * on the server, and any failure fails the whole export (no partial ZIP).
 */
export async function buildExport(
  files: readonly ExportFileRequest[],
  stamp: string,
  fetchCsv: typeof getExportCsv = getExportCsv,
): Promise<{ name: string; blob: Blob }> {
  const name = exportOutputName(files, stamp);
  if (name === null) throw new Error('Nothing to export');
  const blobs: Blob[] = [];
  for (const file of files) {
    blobs.push(await fetchCsv(file.endpoint, file.params));
  }
  if (files.length === 1) return { name, blob: blobs[0] };

  const entries: Record<string, Uint8Array> = {};
  for (let i = 0; i < files.length; i++) {
    entries[exportFileName(files[i].key, stamp)] = new Uint8Array(
      await blobs[i].arrayBuffer(),
    );
  }
  // Loaded only when a ZIP is needed. ONLY the synchronous `zipSync`: the
  // async `zip` runs Web Workers made from blob: URLs, which the production
  // Content-Security-Policy (`script-src 'self'`, no worker-src) blocks.
  const { zipSync } = await import('fflate');
  const zipped = zipSync(entries);
  return { name, blob: new Blob([zipped], { type: 'application/zip' }) };
}

// Long enough for every browser to start reading the file (Safari and
// Firefox can fail when the URL is revoked right after the click).
const REVOKE_AFTER_MS = 60_000;

/**
 * Hand a file to the browser's download. The link is put in the page for the
 * click (older Firefox ignores a click on a detached link) and removed right
 * after.
 */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
