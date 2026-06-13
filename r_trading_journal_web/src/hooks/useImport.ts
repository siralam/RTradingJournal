import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  commitImportSession,
  createCsvImport,
  discardImportSession,
  getImportSession,
  getLatestImportSession,
} from '../utils/api';
import type { ImportSession } from '../types';
import { queryKeys } from './queryKeys';

/**
 * The latest ACTIONABLE import session (or null) — drives re-entry restore on
 * the import page. `null` means a fresh upload screen.
 */
export function useLatestImportSession(enabled = true) {
  return useQuery({
    queryKey: queryKeys.import.latest,
    queryFn: getLatestImportSession,
    enabled,
  });
}

/** How often to poll an in-flight commit (ms). */
const IMPORT_POLL_MS = 1500;

/**
 * Polling cadence for a session query: poll only while the commit is running,
 * stop the moment it reaches a terminal state. Extracted so the poll-stop
 * predicate is unit-testable without mounting the hook.
 */
export function nextImportPollIntervalMs(
  status: ImportSession['status'] | undefined,
): number | false {
  return status === 'COMMITTING' ? IMPORT_POLL_MS : false;
}

/**
 * A single import session by id. While the session is COMMITTING this polls
 * (the commit runs in the background); polling stops the moment the session
 * reaches a terminal state. Pass `''` (and the gate keeps it disabled) when no
 * session id is known yet — mirrors `useTransactionsByPosition`.
 */
export function useImportSession(id: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.import.session(id),
    queryFn: () => getImportSession(id),
    enabled: enabled && !!id,
    refetchInterval: (query) =>
      nextImportPollIntervalMs(query.state.data?.status),
  });
}

/** Upload a CSV and stage a session; seeds the session + latest caches. */
export function useCreateCsvImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof createCsvImport>[0]) =>
      createCsvImport(input),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.session(session.id), session);
      queryClient.setQueryData<ImportSession | null>(
        queryKeys.import.latest,
        session,
      );
    },
  });
}

/** Confirm an import (→ COMMITTING). Refreshes the session + latest caches. */
export function useCommitImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => commitImportSession(id),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.import.session(session.id), session);
      queryClient.setQueryData<ImportSession | null>(
        queryKeys.import.latest,
        session,
      );
    },
  });
}

/** Discard an uncommitted session; clears the latest + session caches. */
export function useDiscardImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => discardImportSession(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<ImportSession | null>(
        queryKeys.import.latest,
        null,
      );
      queryClient.removeQueries({ queryKey: queryKeys.import.session(id) });
    },
  });
}
