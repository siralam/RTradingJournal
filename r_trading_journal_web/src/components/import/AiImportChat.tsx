import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Bot,
  ChevronLeft,
  FileSpreadsheet,
  ListChecks,
  Loader2,
  RotateCw,
  ArrowUp,
  Upload,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AiImportFile, AiImportMessage } from '../../types';
import {
  useAiImportSession,
  useAppendAiMessage,
  useCreateAiSession,
  useDiscardImport,
  useLlmModels,
} from '../../hooks';
import { ApiError } from '../../utils/api';
import { useDialog } from '../DialogProvider';
import { buttonVariants } from '../ds-primitives/button';
import { Textarea } from '../ds-primitives/textarea';
import { cn } from '../ds-primitives/utils';
import { aiFileChatErrorMessage } from './aiFileChatError';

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
 * "Import with AI" — the claude.ai design split view: an assistant chat (left)
 * that proves the model can READ an uploaded csv/xlsx + answer questions about
 * it, and a preview pane (right) that is an honest "nothing parsed yet"
 * placeholder (the slot the shared `ImportReview` fills once structured
 * extraction ships, ADR-43 A1). The session is server-side & resumable. NO
 * extraction / commit yet. Desktop-only (inherits the import page's mobile guard).
 */
export function AiImportChat({
  sessionId,
  onSessionCreated,
  onSessionConflict,
  onExit,
}: AiImportChatProps) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const models = useLlmModels();
  const sessionQuery = useAiImportSession(sessionId ?? '', !!sessionId);
  const createSession = useCreateAiSession();
  const appendMessage = useAppendAiMessage();
  const discard = useDiscardImport();

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [input, setInput] = useState('');
  // The in-flight user question (optimistic bubble); kept on error for retry.
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const threadRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const sending = createSession.isPending || appendMessage.isPending;
  const session = sessionQuery.data;
  const serverMessages: AiImportMessage[] = session?.messages ?? [];
  const sessionFiles: AiImportFile[] = session?.files ?? [];
  const hasSession = !!sessionId;

  const combinedBytes = pendingFiles.reduce((s, f) => s + f.size, 0);

  // Keep the newest message in view.
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }, [serverMessages.length, pending, sending]);

  // A resumed session that vanished server-side (discarded / expired elsewhere)
  // → fall back to the chooser instead of a broken empty chat (mirrors the CSV
  // vanished-session fallback in ImportPage).
  useEffect(() => {
    if (sessionId && sessionQuery.isError) onExit();
  }, [sessionId, sessionQuery.isError, onExit]);

  // AI not configured on the server (503) → a clear dead-end. Only when there is
  // NO session yet: once a session exists it must stay reachable (so the user can
  // "Start over"/discard it and free the single-WIP slot) even if a transient
  // models 503 happens.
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
    !sending &&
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

  // Map a send/append failure. 409 = a WIP import already exists (created in
  // another tab / the CSV flow) → hand off to it (the optimistic bubble is
  // dropped). 404 = the session vanished → leave to the chooser. Everything else
  // is retryable: keep the optimistic bubble + show an inline error + Retry.
  const handleTurnError = (err: unknown) => {
    if (err instanceof ApiError) {
      if (err.status === 409) {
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
    }
    setError(aiFileChatErrorMessage(t, err));
  };

  // Run one turn: create the session (first message) or append (follow-up). The
  // optimistic `pending` bubble is set by the caller; cleared on success/handoff.
  const runTurn = (message: string) => {
    setError(null);
    if (!sessionId) {
      createSession.mutate(
        { files: pendingFiles, message },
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

  // Retry the failed turn: `pending` still holds the unsent question.
  const handleRetry = () => {
    if (sending || pending === null) return;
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
    discard.mutate(sessionId, {
      onSettled: () => onExit(),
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

  return (
    <AiFrame onBack={onExit} showBack={!hasSession}>
      <div className="grid grid-cols-[minmax(360px,400px)_1fr] gap-4 h-[calc(100vh-15rem)] min-h-[480px]">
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
                <div className="flex items-center gap-1.5 text-[11px] text-fg-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-success inline-block" />
                  {t('import.ai.sessionSaved')}
                </div>
              )}
            </div>
            {hasSession && (
              <button
                type="button"
                onClick={() => void handleStartOver()}
                disabled={discard.isPending}
                className="ml-auto text-[11.5px] font-semibold text-fg-muted border border-border-stronger rounded-sm px-2.5 py-1 hover:text-fg hover:bg-surface-sunken disabled:opacity-50 transition-colors"
              >
                {t('import.ai.startOver')}
              </button>
            )}
          </div>

          {/* Thread */}
          <div
            ref={threadRef}
            className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col gap-3"
            role="log"
            aria-live="polite"
            aria-busy={sending}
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

            {sending && (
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
                  disabled={sending}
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

            <div className="flex items-end gap-2">
              {!hasSession && (
                <button
                  type="button"
                  className="w-[38px] h-[38px] shrink-0 inline-flex items-center justify-center rounded-md border border-border-stronger text-fg-muted hover:text-fg hover:bg-surface-sunken transition-colors"
                  onClick={openPicker}
                  aria-label={t('import.ai.attach.ariaLabel')}
                >
                  <Upload className="w-[17px] h-[17px]" />
                </button>
              )}
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  hasSession || pendingFiles.length > 0
                    ? t('import.ai.placeholder')
                    : t('import.ai.placeholderNoFiles')
                }
                rows={3}
                className="min-h-[72px] max-h-[160px] resize-none text-sm"
                aria-label={t('import.ai.placeholder')}
              />
              <button
                type="button"
                className="w-[38px] h-[38px] shrink-0 inline-flex items-center justify-center rounded-md bg-primary text-primary-fg hover:bg-primary-hover disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                onClick={handleSend}
                disabled={!canSend}
                aria-label={t('import.ai.send')}
              >
                <ArrowUp className="w-4 h-4" />
              </button>
            </div>
            <span className="text-[11px] text-fg-muted">
              {hasSession
                ? t('import.ai.composerHintActive')
                : t('import.ai.composerHint')}
            </span>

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

        {/* ── Preview pane (placeholder until extraction ships) ── */}
        <div className="flex flex-col min-h-0 rounded-lg bg-surface shadow-card overflow-hidden">
          <div className="flex items-center gap-2.5 border-b border-border px-[18px] py-3">
            <span className="text-[13.5px] font-bold text-fg">
              {t('import.ai.preview.title')}
            </span>
          </div>
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 px-10 py-10">
            <span className="inline-flex items-center justify-center w-[46px] h-[46px] rounded-full bg-surface-sunken text-fg-muted">
              <ListChecks className="w-5 h-5" />
            </span>
            <span className="text-[13.5px] font-semibold text-fg">
              {t('import.ai.preview.emptyTitle')}
            </span>
            <span className="text-xs text-fg-muted max-w-xs leading-relaxed">
              {t('import.ai.preview.emptySub')}
            </span>
          </div>
        </div>
      </div>
    </AiFrame>
  );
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
