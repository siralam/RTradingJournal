import type { ImportPositionMatching, ImportSession } from '../../types';
import { apiClient } from './client';
import { parseImportSession, type WireImportSession } from './parsers';

/**
 * Data-import API (CSV route — API_CONTRACTS.md "Import"). Every call returns a
 * parsed `ImportSession` (money fields → Decimal) so consumers never touch the
 * wire shape. The AI route (later) will add its own entry points but reuse the
 * same session shape.
 */

export interface CreateCsvImportInput {
  file: File;
  /** IANA timezone the CSV dates are interpreted in. */
  timezone: string;
  positionMatching: ImportPositionMatching;
}

/**
 * Upload a CSV and stage an import session (synchronous preview). Sends
 * `multipart/form-data`; the apiClient detects the FormData body and lets the
 * browser set the multipart boundary. File-level failures throw an `ApiError`
 * whose `details.errorCode` carries the machine code (e.g. `MALFORMED_CSV`).
 */
export async function createCsvImport(
  input: CreateCsvImportInput,
): Promise<ImportSession> {
  const form = new FormData();
  form.append('file', input.file);
  form.append('timezone', input.timezone);
  form.append('positionMatching', input.positionMatching);
  const raw = await apiClient<WireImportSession>('/import/csv', {
    method: 'POST',
    body: form,
  });
  return parseImportSession(raw);
}

/**
 * The newest ACTIONABLE session (AWAITING_CONFIRMATION | COMMITTING) so the
 * import page can restore an in-flight import on entry; `null` when the user
 * has no actionable session (→ fresh upload screen).
 */
export async function getLatestImportSession(): Promise<ImportSession | null> {
  const raw = await apiClient<{ session: WireImportSession | null }>(
    '/import/sessions/latest',
  );
  return raw.session ? parseImportSession(raw.session) : null;
}

/** Full session preview — also the commit-progress poll target. */
export async function getImportSession(id: string): Promise<ImportSession> {
  const raw = await apiClient<WireImportSession>(`/import/sessions/${id}`);
  return parseImportSession(raw);
}

/**
 * Confirm an import. Returns 202 with the session in COMMITTING; the commit
 * runs in the background and completion arrives via the header bell. Failed
 * rows are skipped server-side. Throws on 409 (not committable) / 422 (no valid
 * rows).
 */
export async function commitImportSession(id: string): Promise<ImportSession> {
  const raw = await apiClient<WireImportSession>(
    `/import/sessions/${id}/commit`,
    { method: 'POST' },
  );
  return parseImportSession(raw);
}

/** Discard an uncommitted session (AWAITING_CONFIRMATION → DISCARDED). */
export async function discardImportSession(id: string): Promise<void> {
  return apiClient<void>(`/import/sessions/${id}/discard`, { method: 'POST' });
}
