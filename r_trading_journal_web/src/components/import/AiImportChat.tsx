import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bot,
  ChevronLeft,
  FileSpreadsheet,
  Info,
  ListChecks,
  Loader2,
  Paperclip,
  RotateCw,
  Send,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  AiImportFile,
  AiImportMessage,
  ImportPositionMatching,
  UserSettings,
} from '../../types';
import {
  queryKeys,
  useAiImportSession,
  useAppendAiMessage,
  useCommitAiImport,
  useCreateAiSession,
  useDiscardImport,
  useLlmModels,
  useUserSettings,
  useUserTimezone,
} from '../../hooks';
import { ApiError } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { Button, buttonVariants } from '../ds-primitives/button';
import { Textarea } from '../ds-primitives/textarea';
import { TimezoneCombobox } from '../ds-primitives/timezone-combobox';
import { cn } from '../ds-primitives/utils';
import { Segmented } from '../ds/Segmented';
import { aiFileChatErrorMessage } from './aiFileChatError';
import { ImportReview } from './ImportReview';
import { ImportStatusScreen } from './ImportStatusScreen';
import { invalidateAfterImport } from './invalidateAfterImport';

/** Client-side caps — mirror the backend (`AI_IMPORT_MAX_*`) for instant feedback. */
const MAX_COMBINED_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_FILES = 10;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

interface AiImportChatProps {
  /** An existing AI session to resume, or null for a fresh one (created on the
   * first send). */
  sessionId: string | null;
  /** Called with the new session id once the first message creates it. */
  onSessionCreated: (id: string) => void;
  /** A fresh send hit 409 — another import is already in progress. The parent
   * resyncs to the user's actual work-in-progress session (CSV or AI). */
  onSessionConflict: () => void;
  /** Leave the AI flow (after discard, the session vanished, or back to the
   * method chooser). */
  onExit: () => void;
}

/**
 * "Import with AI" — the claude.ai design split view (ADR-43 A1). The left chat
 * turns the user's instruction(s) into a structured extraction; the right pane
 * shows the parsed preview by reusing the shared CSV `ImportReview` (then the
 * `ImportStatusScreen` once committing). Each turn is ASYNC + resumable — the
 * session is server-side, so the user can leave mid-extraction. Confirm commits
 * via the shared, source-blind endpoint. Desktop-only (inherits the import page's
 * mobile guard).
 */
export function AiImportChat({
  sessionId,
  onSessionCreated,
  onSessionConflict,
  onExit,
}: AiImportChatProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const queryClient = useQueryClient();
  const journalTz = useUserTimezone();
  const models = useLlmModels();
  const userSettings = useUserSettings();
  const sessionQuery = useAiImportSession(sessionId ?? '', !!sessionId);
  const createSession = useCreateAiSession();
  const appendMessage = useAppendAiMessage();
  const commit = useCommitAiImport();
  const discard = useDiscardImport();

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [input, setInput] = useState('');
  // The in-flight user instruction (optimistic bubble); kept on error for retry.
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  // First-message options (captured on the session; drive the eventual commit).
  const [pickedTz, setPickedTz] = useState<string | null>(null);
  const [matching, setMatching] = useState<ImportPositionMatching>('MERGE');

  const threadRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const timezone = pickedTz ?? journalTz ?? 'UTC';
  const session = sessionQuery.data;
  const status = session?.status;
  const serverMessages: AiImportMessage[] = session?.messages ?? [];
  const sessionFiles: AiImportFile[] = session?.files ?? [];
  const hasSession = !!sessionId;
  // Monthly AI cost cap reached → the assistant is paused (input disabled +
  // banner). The server flag is authoritative; a 429 caught mid-session writes
  // it optimistically into the cache (so a later month-reset / cap raise simply
  // refetches back to false — no sticky local latch). Defaults false while the
  // query loads; the 429 gate is the real backstop (ADR-44).
  const capReached = userSettings.data?.reachedAiUsageCap ?? false;

  // The model request itself is brief; the extraction then runs server-side
  // (AI_EXTRACTING). Both keep the "thinking" indicator up and the composer locked.
  const sending = createSession.isPending || appendMessage.isPending;
  const extracting = status === 'AI_EXTRACTING';
  const busy = sending || extracting;
  // A new turn is allowed only from a resting state (matches the backend's
  // CLAIMABLE_FOR_TURN); before any session exists the first message is allowed.
  const claimable =
    !hasSession ||
    status === 'AI_CHATTING' ||
    status === 'AWAITING_CONFIRMATION';

  const combinedBytes = pendingFiles.reduce((s, f) => s + f.size, 0);

  // Keep the newest message in view.
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }, [serverMessages.length, pending, busy]);

  // The commit landed → the imported data is live; refresh the rest of the app.
  useEffect(() => {
    if (status === 'COMMITTED') invalidateAfterImport(queryClient);
  }, [status, queryClient]);

  // Fresh cap read when entering the AI import view: the global userSettings
  // cache can be minutes stale, so a user already capped elsewhere would
  // otherwise see an enabled input until the first 429 (ADR-44).
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.userSettings.all,
    });
  }, [queryClient]);

  // A turn's real AI cost is metered server-side AFTER the request returns (when
  // the async extraction completes), so refresh the cap flag when extraction
  // transitions running → done — a turn just finished and its cost (if any) is
  // now in the ledger (ADR-44).
  const wasExtracting = useRef(false);
  useEffect(() => {
    if (wasExtracting.current && !extracting) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.userSettings.all,
      });
    }
    wasExtracting.current = extracting;
  }, [extracting, queryClient]);

  // A resumed session that vanished server-side (discarded / expired elsewhere)
  // → fall back to the chooser instead of a broken empty chat.
  useEffect(() => {
    if (sessionId && sessionQuery.isError) onExit();
  }, [sessionId, sessionQuery.isError, onExit]);

  // AI not configured on the server (503) → a clear dead-end. Only when there is
  // NO session yet: once a session exists it must stay reachable (so the user can
  // "Start over"/discard it and free the single-WIP slot) even on a transient 503.
  if (
    !hasSession &&
    models.error instanceof ApiError &&
    models.error.status === 503
  ) {
    return (
      <AiFrame onBack={onExit} showBack>
        <div className="rounded-lg bg-surface shadow-card p-12" role="alert">
          <div className="flex flex-col items-center text-center gap-2">
            <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-destructive-soft text-destructive mb-2">
              <AlertTriangle className="w-5 h-5" />
            </span>
            <div className="text-[17px] font-bold text-fg">
              {t('import.ai.unavailableTitle')}
            </div>
            <div className="text-sm text-fg-muted max-w-md leading-relaxed">
              {t('import.ai.unavailableBody')}
            </div>
            <Link
              to="/import"
              onClick={onExit}
              className={cn(
                buttonVariants({ variant: 'ghost' }),
                'no-underline mt-3.5',
              )}
            >
              {t('import.backToMethods')}
            </Link>
          </div>
        </div>
      </AiFrame>
    );
  }

  const canSend =
    !busy &&
    claimable &&
    !capReached &&
    input.trim().length > 0 &&
    (hasSession || pendingFiles.length > 0);

  // Merge newly-picked files into the pending set (client mirror of the backend
  // caps). Only used before the first message — a session's files are fixed.
  const addFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    setFileError(null);
    const next = [...pendingFiles];
    for (const f of Array.from(incoming)) {
      if (!/\.(csv|xlsx)$/i.test(f.name)) {
        setFileError(t('import.ai.fileError.unsupported'));
        continue;
      }
      if (f.size === 0) {
        setFileError(t('import.ai.fileError.unreadable'));
        continue;
      }
      if (next.some((a) => a.name === f.name && a.size === f.size)) continue;
      next.push(f);
    }
    if (next.length > MAX_FILES) {
      setFileError(t('import.ai.fileError.tooMany'));
      return;
    }
    if (next.reduce((s, f) => s + f.size, 0) > MAX_COMBINED_BYTES) {
      setFileError(t('import.ai.fileError.tooLarge'));
      return;
    }
    setPendingFiles(next);
  };

  const removeFile = (index: number) => {
    setFileError(null);
    setPendingFiles(pendingFiles.filter((_, i) => i !== index));
  };

  // Map a send/append failure. 409 `IMPORT_SESSION_EXISTS` = a WIP import already
  // exists (another tab / the CSV flow) → hand off. 404 = the session vanished →
  // leave. `EXTRACTION_IN_PROGRESS` = the server already has a turn running (e.g.
  // our request landed but its response was lost) → reconcile: drop the optimistic
  // bubble and RESUME POLLING so we follow the in-flight turn instead of dead-
  // ending on a "busy" message. Everything else is retryable: keep the optimistic
  // bubble + show an inline error + Retry.
  const handleTurnError = (err: unknown) => {
    if (err instanceof ApiError) {
      const code = (err.details as { errorCode?: string } | null)?.errorCode;
      if (err.status === 409 && code === 'IMPORT_SESSION_EXISTS') {
        setPending(null);
        setPendingFiles([]);
        onSessionConflict();
        return;
      }
      if (err.status === 404) {
        setPending(null);
        onExit();
        return;
      }
      if (
        err.status === 409 &&
        code === 'EXTRACTION_IN_PROGRESS' &&
        sessionId
      ) {
        setPending(null);
        void queryClient.invalidateQueries({
          queryKey: queryKeys.import.aiSession(sessionId),
        });
        return;
      }
      if (err.status === 429 && code === 'AI_USAGE_CAP_REACHED') {
        // Cap hit mid-session. Optimistically flip the cached flag so the input
        // disables immediately (the banner explains it), then refetch to confirm
        // from the authoritative server. No inline retry — retrying stays capped
        // (ADR-44).
        setPending(null);
        queryClient.setQueryData<UserSettings>(
          queryKeys.userSettings.all,
          (old) => (old ? { ...old, reachedAiUsageCap: true } : old),
        );
        void queryClient.invalidateQueries({
          queryKey: queryKeys.userSettings.all,
        });
        return;
      }
    }
    setError(aiFileChatErrorMessage(t, err));
  };

  // Run one turn: create the session (first message) or append a refine. The
  // optimistic `pending` bubble is set by the caller; cleared on success/handoff.
  // The turn is async — on success the session is in AI_EXTRACTING and the poll
  // takes over (no need to keep `sending` until the model finishes).
  const runTurn = (message: string) => {
    setError(null);
    if (!sessionId) {
      createSession.mutate(
        { files: pendingFiles, message, timezone, positionMatching: matching },
        {
          onSuccess: (created) => {
            setPending(null);
            setPendingFiles([]);
            onSessionCreated(created.id);
          },
          onError: handleTurnError,
        },
      );
    } else {
      appendMessage.mutate(
        { sessionId, message },
        { onSuccess: () => setPending(null), onError: handleTurnError },
      );
    }
  };

  const handleSend = () => {
    if (!canSend) return;
    const message = input.trim();
    setInput('');
    setPending(message);
    runTurn(message);
  };

  // Retry the failed turn: `pending` still holds the unsent instruction.
  const handleRetry = () => {
    if (busy || pending === null) return;
    runTurn(pending);
  };

  const handleStartOver = async () => {
    if (!sessionId) {
      onExit();
      return;
    }
    const ok = await dialog.showDialog({
      title: t('import.ai.startOverTitle'),
      message: t('import.ai.startOverBody'),
      primaryButton: {
        label: t('import.ai.startOverConfirm'),
        variant: 'destructive',
      },
      showCancel: true,
      cancelLabel: t('import.ai.startOverCancel'),
      icon: 'warning',
    });
    if (!ok) return;
    discard.mutate(sessionId, { onSettled: () => onExit() });
  };

  const handleConfirm = () => {
    if (!sessionId || commit.isPending) return;
    commit.mutate(sessionId, {
      onError: () => {
        void dialog.error(t('import.commitFailedToast'));
        // The session may now be terminal/gone server-side (409). Re-read so the
        // pane reflects the true status instead of a stale preview.
        void queryClient.invalidateQueries({
          queryKey: queryKeys.import.aiSession(sessionId),
        });
      },
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const openPicker = () => fileInputRef.current?.click();

  // The files shown on the first user bubble: the persisted session's files, or
  // (before the session exists) the pending upload.
  const firstBubbleFiles: AiImportFile[] = hasSession
    ? sessionFiles
    : pendingFiles.map((f) => ({ filename: f.name, bytes: f.size }));

  // The left "Start over" is the single discard affordance ONLY while the right
  // pane shows no action of its own (chatting / extracting). At
  // AWAITING_CONFIRMATION the ImportReview owns "Start over"; at COMMITTING/done
  // the ImportStatusScreen owns the reset.
  const showLeftStartOver =
    hasSession && (status === 'AI_CHATTING' || status === 'AI_EXTRACTING');

  return (
    <AiFrame onBack={onExit} showBack={!hasSession}>
      {/* `ai-import-panes` / `ai-import-preview` are hooks for the front
          page's picture of this screen (landing.css): it sets a fixed height
          and, on a phone, shows the chat only. */}
      <div className="ai-import-panes grid grid-cols-[minmax(360px,400px)_1fr] gap-4 h-[calc(100vh-15rem)] min-h-[480px]">
        {/* ── Chat pane ── */}
        <div className="flex flex-col min-h-0 rounded-lg bg-surface shadow-card overflow-hidden">
          {/* Header */}
          <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
            <span className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-full bg-dividends-soft text-dividends">
              <Bot className="w-[17px] h-[17px]" />
            </span>
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold text-fg">
                {t('import.ai.assistantTitle')}
              </div>
              {hasSession && (
                <div className="text-[11px] text-fg-muted">
                  {t('import.ai.sessionSaved')}
                </div>
              )}
            </div>
          </div>

          {/* Thread */}
          <div
            ref={threadRef}
            className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-3"
            role="log"
            aria-live="polite"
            aria-busy={busy}
          >
            <ChatBubble role="assistant" content={t('import.ai.welcome')} />

            {serverMessages.map((m, i) => (
              <ChatBubble
                key={i}
                role={m.role}
                content={m.content}
                files={
                  i === 0 && m.role === 'user' ? firstBubbleFiles : undefined
                }
              />
            ))}

            {pending !== null && (
              <ChatBubble
                role="user"
                content={pending}
                files={
                  serverMessages.length === 0 ? firstBubbleFiles : undefined
                }
              />
            )}

            {busy && (
              <div className="self-start inline-flex items-center gap-2 rounded-lg bg-surface-sunken border border-dashed border-border-stronger px-3 py-2.5 text-[12.5px] text-fg-muted">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>
                  {t('import.ai.thinking')}
                  <span className="block text-[11px] mt-0.5">
                    {t('import.ai.thinkingSub')}
                  </span>
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="self-start max-w-[90%] flex flex-wrap items-center gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-[13px] text-destructive"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={busy}
                  className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 hover:no-underline disabled:opacity-50"
                >
                  <RotateCw className="w-3 h-3" />
                  {t('import.ai.retry')}
                </button>
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="border-t border-border px-3.5 py-3 flex flex-col gap-2">
            {/* First-message import options (timezone + matching) — fixed once the
                session is created. */}
            {!hasSession && (
              <div className="grid gap-2.5 mb-0.5">
                <div>
                  <span className="block text-[11px] font-semibold text-fg-subtle mb-1">
                    {t('import.options.timezoneLabel')}
                  </span>
                  <TimezoneCombobox value={timezone} onChange={setPickedTz} />
                </div>
                <div>
                  <span className="block text-[11px] font-semibold text-fg-subtle mb-1">
                    {t('import.options.matchingLabel')}
                  </span>
                  <Segmented<ImportPositionMatching>
                    compact
                    aria-label={t('import.options.matchingLabel')}
                    value={matching}
                    onChange={setMatching}
                    options={[
                      {
                        value: 'MERGE',
                        label: t('import.options.matchingMerge'),
                      },
                      {
                        value: 'CREATE_NEW',
                        label: t('import.options.matchingNew'),
                      },
                    ]}
                  />
                </div>
              </div>
            )}

            {/* Attach: a compact text button above the input (first message only). */}
            {!hasSession && (
              <button
                type="button"
                onClick={openPicker}
                className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:text-primary-hover transition-colors"
              >
                <Paperclip className="w-3.5 h-3.5" />
                {t('import.ai.attachButton')}
              </button>
            )}
            {/* Accuracy heads-up: AI extraction degrades on big files. */}
            {!hasSession && (
              <span className="inline-flex items-start gap-1.5 text-[11px] leading-relaxed text-fg-muted">
                <Info className="w-3.5 h-3.5 shrink-0 mt-px text-warning" />
                {t('import.ai.fileSizeWarning')}
              </span>
            )}
            {!hasSession && pendingFiles.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap gap-1.5">
                  {pendingFiles.map((f, i) => (
                    <FileChip
                      key={`${f.name}-${f.size}-${i}`}
                      name={f.name}
                      size={formatBytes(f.size)}
                      onRemove={() => removeFile(i)}
                      removeLabel={t('import.ai.removeFile', { name: f.name })}
                    />
                  ))}
                </div>
                <span className="text-[11px] text-fg-muted">
                  {t('import.ai.filesSummary', {
                    count: pendingFiles.length,
                    size: formatBytes(combinedBytes),
                    max: formatBytes(MAX_COMBINED_BYTES),
                  })}
                </span>
              </div>
            )}
            {fileError && (
              <span
                role="alert"
                className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-destructive"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                {fileError}
              </span>
            )}

            {capReached && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-[13px] text-destructive"
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{t('import.ai.usageCapReached')}</span>
              </div>
            )}

            {/* Send is aligned to the TOP of the (multi-row) input. */}
            <div className="flex items-start gap-2">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={(hasSession && !claimable) || capReached}
                placeholder={
                  extracting
                    ? t('import.ai.placeholderExtracting')
                    : hasSession || pendingFiles.length > 0
                      ? t('import.ai.placeholder')
                      : t('import.ai.placeholderNoFiles')
                }
                rows={3}
                className="min-h-[72px] max-h-[160px] resize-none text-sm"
                aria-label={t('import.ai.placeholder')}
              />
              <button
                type="button"
                className="w-[38px] h-[38px] shrink-0 inline-flex items-center justify-center rounded-md bg-primary-fill text-primary-fg hover:bg-primary-fill-hover disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                onClick={handleSend}
                disabled={!canSend}
                aria-label={t('import.ai.send')}
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <span className="text-[11px] text-fg-muted">
              {hasSession
                ? t('import.ai.composerHintActive')
                : t('import.ai.composerHint')}
            </span>

            {/* Start over: destructive, below the input. */}
            {showLeftStartOver && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void handleStartOver()}
                disabled={discard.isPending}
                className="self-start mt-0.5"
              >
                <RotateCw className="w-3.5 h-3.5" />
                {t('import.ai.startOver')}
              </Button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx"
              multiple
              className="hidden"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* ── Preview pane (driven by the session status) ── */}
        <div className="ai-import-preview flex flex-col min-h-0 rounded-lg bg-surface shadow-card overflow-hidden">
          <div className="flex items-center gap-2.5 border-b border-border px-[18px] py-3">
            <span className="text-[13.5px] font-bold text-fg">
              {t('import.ai.preview.title')}
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto">
            {renderPreview()}
          </div>
        </div>
      </div>
    </AiFrame>
  );

  function renderPreview() {
    if (session && status === 'AWAITING_CONFIRMATION') {
      return (
        <div className="p-4">
          <ImportReview
            session={session}
            confirming={commit.isPending}
            onConfirm={handleConfirm}
            onReplace={() => void handleStartOver()}
            replaceLabel={t('import.ai.startOver')}
            stickyActions
          />
        </div>
      );
    }
    if (
      session &&
      (status === 'COMMITTING' || status === 'COMMITTED' || status === 'FAILED')
    ) {
      return (
        <div className="p-4">
          <ImportStatusScreen
            session={session}
            onDiscard={() => void handleStartOver()}
            onImportMore={onExit}
            discarding={discard.isPending}
          />
        </div>
      );
    }
    // No preview yet: extracting → a working state; otherwise the empty slot.
    return (
      <div className="h-full flex flex-col items-center justify-center text-center gap-2 px-10 py-10">
        <span
          className={cn(
            'inline-flex items-center justify-center w-[46px] h-[46px] rounded-full',
            extracting
              ? 'bg-dividends-soft text-dividends'
              : 'bg-surface-sunken text-fg-muted',
          )}
        >
          {extracting ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <ListChecks className="w-5 h-5" />
          )}
        </span>
        <span className="text-[13.5px] font-semibold text-fg">
          {extracting
            ? t('import.ai.preview.extractingTitle')
            : t('import.ai.preview.emptyTitle')}
        </span>
        <span className="text-xs text-fg-muted max-w-xs leading-relaxed">
          {extracting
            ? t('import.ai.preview.extractingSub')
            : t('import.ai.preview.emptySub')}
        </span>
      </div>
    );
  }
}

/** Page chrome: an optional "Import methods" back link + the heading. */
function AiFrame({
  onBack,
  showBack,
  children,
}: {
  onBack: () => void;
  showBack: boolean;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div>
      {showBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 -ml-1.5 mb-1.5 px-2 py-1 rounded-sm text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-sunken transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          {t('import.backToMethods')}
        </button>
      )}
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-fg">
          {t('import.ai.heading')}
        </h1>
        <p className="text-sm text-fg-muted">{t('import.ai.subtitle')}</p>
      </div>
      {children}
    </div>
  );
}

function ChatBubble({
  role,
  content,
  files,
}: {
  role: AiImportMessage['role'];
  content: string;
  files?: AiImportFile[];
}) {
  const isUser = role === 'user';
  return (
    <div
      className={cn('flex gap-2.5 max-w-full', isUser && 'flex-row-reverse')}
    >
      {!isUser && (
        <span className="w-[26px] h-[26px] shrink-0 mt-0.5 inline-flex items-center justify-center rounded-full bg-dividends-soft text-dividends">
          <Bot className="w-4 h-4" />
        </span>
      )}
      <div
        className={cn(
          'min-w-0 text-[13px] leading-relaxed px-3.5 py-2.5 rounded-2xl whitespace-pre-wrap break-words',
          isUser
            ? 'bg-primary-soft text-fg rounded-tr-sm'
            : 'bg-surface-sunken border border-border text-fg rounded-tl-sm',
        )}
      >
        {files && files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-1.5">
            {files.map((f, i) => (
              <span
                key={`${f.filename}-${i}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-border-stronger bg-surface px-2.5 py-1 text-xs font-semibold"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-fg-muted" />
                <span className="truncate max-w-[160px]">{f.filename}</span>
                <span className="font-normal text-fg-muted text-[11px]">
                  {formatBytes(f.bytes)}
                </span>
              </span>
            ))}
          </div>
        )}
        {content}
      </div>
    </div>
  );
}

function FileChip({
  name,
  size,
  onRemove,
  removeLabel,
}: {
  name: string;
  size: string;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 max-w-full rounded-md border border-border bg-surface px-2 py-1 text-xs">
      <FileSpreadsheet className="w-3.5 h-3.5 text-fg-muted shrink-0" />
      <span className="font-medium text-fg truncate">{name}</span>
      <span className="text-fg-muted shrink-0">{size}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        className="shrink-0 text-fg-muted hover:text-destructive transition-colors"
      >
        <X className="w-3 h-3" />
      </button>
    </span>
  );
}
