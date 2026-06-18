import type {
  AiImportSession,
  ImportPositionMatching,
  ImportSession,
} from '../../types';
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
 * Upload a CSV and stage an import session. Sends `multipart/form-data`; the
 * apiClient detects the FormData body and lets the browser set the multipart
 * boundary. Returns **202** with a `VALIDATING` session (empty rows/symbols,
 * null counts) — validation runs in the background; poll the session until it
 * flips to `AWAITING_CONFIRMATION` / `VALIDATION_FAILED`. Request-malformed
 * failures throw an `ApiError` whose `details.errorCode` carries the machine
 * code; **409 `IMPORT_SESSION_EXISTS`** when the user already has an unfinished
 * import (single-WIP — resync to it via `getLatestImportSession`).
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
 * The newest NON-TERMINAL session (VALIDATING | VALIDATION_FAILED |
 * AWAITING_CONFIRMATION | COMMITTING | FAILED) so the single-state import page
 * renders the matching screen on entry; `null` (COMMITTED / DISCARDED / none) →
 * the method chooser.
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

export interface CreateAiSessionInput {
  /** The csv/xlsx files to ask about (the first message only). */
  files: File[];
  /** The user's first question / instruction. */
  message: string;
}

/**
 * Start an AI file-read chat session (`POST /import/ai/sessions`, IMPORT_DESIGN
 * §10). Sends `multipart/form-data` (each file under `files` + a `payload` JSON
 * `{ message }`); the apiClient lets the browser set the multipart boundary. The
 * session is PERSISTED (resume on re-entry). Throws an `ApiError` on **409**
 * (`IMPORT_SESSION_EXISTS` — an unfinished import already exists), 413 (files too
 * large), 429 (rate limited), 502 (upstream), or 503 (AI not configured); a 4xx
 * carries a machine `errorCode` in `details`.
 */
export async function createAiSession(
  input: CreateAiSessionInput,
): Promise<AiImportSession> {
  const form = new FormData();
  for (const file of input.files) form.append('files', file);
  form.append('payload', JSON.stringify({ message: input.message }));
  return apiClient<AiImportSession>('/import/ai/sessions', {
    method: 'POST',
    body: form,
  });
}

/** Send a follow-up question in an existing AI session. The server already holds
 * the files + history, so only the new message is sent. */
export async function appendAiMessage(
  sessionId: string,
  message: string,
): Promise<AiImportSession> {
  return apiClient<AiImportSession>(
    `/import/ai/sessions/${sessionId}/messages`,
    { method: 'POST', body: { message } },
  );
}

/** Read an AI session (the conversation + file names/sizes) for resume. */
export async function getAiSession(id: string): Promise<AiImportSession> {
  return apiClient<AiImportSession>(`/import/ai/sessions/${id}`);
}
