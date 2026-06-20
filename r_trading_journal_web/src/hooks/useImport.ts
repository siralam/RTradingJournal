import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  appendAiMessage,
  commitImportSession,
  createAiSession,
  createCsvImport,
  discardImportSession,
  getAiSession,
  getImportSession,
  getLatestImportSession,
} from '../utils/api';
import type { ImportSession } from '../types';
import { queryKeys } from './queryKeys';

/**
 * The latest NON-TERMINAL import session (or null) — the single source of truth
 * for the import page. The backend returns any work-in-progress state
 * (VALIDATING / VALIDATION_FAILED / AWAITING_CONFIRMATION / COMMITTING / FAILED);
 * `null` (COMMITTED / DISCARDED / none) → the method chooser.
 *
 * `staleTime: 0` (overriding the 5-min global default) so the restore decision
 * is taken from current server truth on every page entry, never a stale cached
 * value — e.g. a session that finished or was discarded since the last visit
 * must NOT be resurfaced.
 */
export function useLatestImportSession(enabled = true) {
  return useQuery({
    queryKey: queryKeys.import.latest,
    queryFn: getLatestImportSession,
    enabled,
    staleTime: 0,
  });
}

/** How often to poll an in-flight validation / commit (ms). */
const IMPORT_POLL_MS = 1500;

/**
 * Polling cadence for a session query: poll while the server is doing async work
 * (VALIDATING or COMMITTING), stop the moment it reaches a settled state
 * (preview ready, done, or failed). Extracted so the poll-stop predicate is
 * unit-testable without mounting the hook.
 */
export function nextImportPollIntervalMs(
  status: ImportSession['status'] | undefined,
): number | false {
  // AI_EXTRACTING is the AI route's async-work state (alongside VALIDATING /
  // COMMITTING) — poll until the extraction turn settles. Harmless for CSV
  // sessions, which never enter it.
  return status === 'VALIDATING' ||
    status === 'COMMITTING' ||
    status === 'AI_EXTRACTING'
    ? IMPORT_POLL_MS
    : false;
}

/**
 * A single import session by id. While the session is VALIDATING or COMMITTING
 * this polls (the work runs in the background); polling stops the moment the
 * session settles. Pass `''` (and the gate keeps it disabled) when no session id
 * is known yet — mirrors `useTransactionsByPosition`.
 *
 * `staleTime: 0` so a restored session always re-reads its current status on
 * mount (the seeded snapshot from a create/commit is shown first, then
 * reconciled) instead of trusting a 5-min-stale cache.
 */
export function useImportSession(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.import.session(id),
    queryFn: () => getImportSession(id),
    enabled: enabled && !!id,
    staleTime: 0,
    refetchInterval: (query) =>
      nextImportPollIntervalMs(query.state.data?.status),
  });
}

// NOTE: the mutations seed only the per-id `session` cache (so the wizard shows
// the new preview / COMMITTING status without a fetch flash). They deliberately
// do NOT seed `import.latest`: that key is pure server truth re-fetched on each
// page entry, and seeding it with a session that later becomes non-actionable
// is exactly what would mis-restore a finished import on re-entry.

/** Upload a CSV and stage a session; seeds the per-id session cache. */
export function useCreateCsvImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof createCsvImport>[0]) =>
      createCsvImport(input),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.session(session.id), session);
    },
  });
}

/** Confirm an import (→ COMMITTING). Seeds the per-id session cache. */
export function useCommitImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commitImportSession(id),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.session(session.id), session);
    },
  });
}

/** Discard an uncommitted session; drops its per-id session cache. */
export function useDiscardImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => discardImportSession(id),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.import.session(id) });
    },
  });
}

/** Confirm an AI session via the shared, source-blind commit endpoint. The commit
 * returns the base session (COMMITTING) which lacks the AI files/messages, so we
 * INVALIDATE the AI session key rather than seed it — the poll then refetches the
 * full superset and follows COMMITTING → COMMITTED. */
export function useCommitAiImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commitImportSession(id),
    onSuccess: (_session, id) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.import.aiSession(id),
      });
    },
  });
}

/** Start an AI file-read chat session (first message + files). Seeds the AI
 * session cache so a resume re-render shows the conversation without a fetch. */
export function useCreateAiSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof createAiSession>[0]) =>
      createAiSession(input),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.aiSession(session.id), session);
    },
  });
}

/** Send a follow-up question in an AI session; refreshes the session cache. */
export function useAppendAiMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { sessionId: string; message: string }) =>
      appendAiMessage(vars.sessionId, vars.message),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.aiSession(session.id), session);
    },
  });
}

/** Read an AI session for resume + polling. While an extraction turn (or the
 * commit) is in flight (AI_EXTRACTING / COMMITTING) this polls; it stops the
 * moment the session settles to a preview / chatting / terminal state. */
export function useAiImportSession(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.import.aiSession(id),
    queryFn: () => getAiSession(id),
    enabled: enabled && !!id,
    staleTime: 0,
    refetchInterval: (query) =>
      nextImportPollIntervalMs(query.state.data?.status),
  });
}
