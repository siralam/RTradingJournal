import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ChevronLeft,
  Loader2,
  RotateCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { LlmChatMessage } from '../../types';
import { useLlmChat, useLlmModels } from '../../hooks';
import { ApiError } from '../../utils/api';
import { Card } from '../ds/Card';
import { Button, buttonVariants } from '../ds-primitives/button';
import { Textarea } from '../ds-primitives/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { cn } from '../ds-primitives/utils';
import { chatErrorMessage } from './aiChatError';

interface AiImportChatProps {
  /** Return to the method chooser. */
  onBack: () => void;
}

/**
 * Plain AI chatbox shown when the user picks "Import with AI" — Milestone 1, with
 * **no import context yet** (ADR-43). It proves the OpenRouter pipe: pick a model,
 * send a message, see the reply. File upload + canonical-row extraction come later.
 * Desktop-only (inherits the import page's mobile guard).
 */
export function AiImportChat({ onBack }: AiImportChatProps) {
  const { t } = useTranslation();
  const models = useLlmModels();
  const chat = useLlmChat();

  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [messages, setMessages] = useState<LlmChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Default to the first model without prop→state sync: the user's pick wins,
  // otherwise fall back to the first loaded model.
  const effectiveModel = selectedModel ?? models.data?.[0]?.id ?? null;

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight });
  }, [messages, chat.isPending]);

  // AI not configured on the server (503) → a clear dead-end, not an empty chat.
  if (models.error instanceof ApiError && models.error.status === 503) {
    return (
      <AiChatFrame onBack={onBack}>
        <Card className="p-12" role="alert">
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
            <div className="mt-3.5">
              <Link
                to="/import"
                onClick={onBack}
                className={cn(
                  buttonVariants({ variant: 'ghost' }),
                  'no-underline',
                )}
              >
                {t('import.backToMethods')}
              </Link>
            </div>
          </div>
        </Card>
      </AiChatFrame>
    );
  }

  // Three distinct catalog states (a failed load and a genuinely empty catalog
  // must NOT show the same message). The 503 "not configured" case already
  // early-returned above, so `isError` here means a non-503 fetch failure.
  const modelsLoading = models.isPending;
  const modelsErrored = models.isError;
  const modelList = models.data ?? [];
  const modelsEmpty =
    !modelsLoading && !modelsErrored && modelList.length === 0;
  // One configured model → a static label (no pointless dropdown); >1 → a picker.
  const singleModel =
    !modelsLoading && !modelsErrored && modelList.length === 1
      ? modelList[0]
      : null;
  const multipleModels = modelList.length > 1;

  const canSend =
    !!effectiveModel && input.trim().length > 0 && !chat.isPending;

  // Send the given history and append the reply. Shared by a fresh send and the
  // error-banner retry (which re-sends the last user message unchanged).
  const runChat = (history: LlmChatMessage[]) => {
    if (!effectiveModel) return;
    setError(null);
    chat.mutate(
      { model: effectiveModel, messages: history },
      {
        onSuccess: (res) =>
          setMessages((prev) => [
            ...prev,
            { role: 'assistant', content: res.content },
          ]),
        onError: (err) => setError(chatErrorMessage(t, err)),
      },
    );
  };

  const handleSend = () => {
    if (!canSend || !effectiveModel) return;
    const userMessage: LlmChatMessage = { role: 'user', content: input.trim() };
    const next = [...messages, userMessage];
    setMessages(next);
    setInput('');
    runChat(next);
  };

  // Retry the last turn: `messages` already ends with the user message whose
  // send failed (no assistant reply was appended), so just re-send it.
  const handleRetry = () => {
    if (chat.isPending || messages.length === 0) return;
    runChat(messages);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter inserts a newline.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <AiChatFrame onBack={onBack}>
      <Card className="p-0 overflow-hidden">
        {/* Header: title + model picker */}
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-fg">
            <Sparkles className="w-4 h-4 text-dividends" />
            {t('import.ai.title')}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-fg-muted">
              {t('import.ai.modelLabel')}
            </span>
            {modelsLoading ? (
              <span className="text-xs text-fg-muted">
                {t('import.ai.modelLoading')}
              </span>
            ) : singleModel ? (
              <span className="text-xs font-semibold text-fg">
                {singleModel.label}
              </span>
            ) : multipleModels ? (
              <Select
                value={effectiveModel ?? undefined}
                onValueChange={setSelectedModel}
              >
                <SelectTrigger className="w-[260px] h-8 text-xs">
                  <SelectValue placeholder={t('import.ai.modelEmpty')} />
                </SelectTrigger>
                <SelectContent>
                  {modelList.map((m) => (
                    <SelectItem key={m.id} value={m.id} className="text-xs">
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <span className="text-xs text-fg-muted">
                {t('import.ai.modelEmpty')}
              </span>
            )}
          </div>
        </div>

        {/* Message list */}
        <div
          ref={listRef}
          className="min-h-[360px] max-h-[460px] overflow-y-auto px-4 py-4 flex flex-col gap-3"
          role="log"
          aria-live="polite"
          aria-busy={chat.isPending}
        >
          {modelsErrored ? (
            <CenteredHint icon="error" text={t('import.ai.modelsError')} />
          ) : modelsEmpty ? (
            <CenteredHint icon="error" text={t('import.ai.modelEmpty')} />
          ) : messages.length === 0 && !chat.isPending ? (
            <CenteredHint icon="spark" text={t('import.ai.empty')} />
          ) : (
            messages.map((m, i) => (
              <ChatBubble key={i} role={m.role} content={m.content} />
            ))
          )}
          {chat.isPending && (
            <div className="self-start inline-flex items-center gap-2 rounded-2xl bg-surface-sunken px-3 py-2 text-sm text-fg-muted">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {t('import.ai.thinking')}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="self-start max-w-[85%] flex flex-wrap items-center gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-[13px] text-destructive"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={handleRetry}
                disabled={chat.isPending}
                className="inline-flex items-center gap-1 font-semibold underline underline-offset-2 hover:no-underline disabled:opacity-50"
              >
                <RotateCw className="w-3 h-3" />
                {t('import.ai.retry')}
              </button>
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-border px-4 py-3 flex items-end gap-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('import.ai.placeholder')}
            disabled={!effectiveModel}
            rows={1}
            className="min-h-[40px] max-h-[140px] resize-none text-sm"
            aria-label={t('import.ai.placeholder')}
          />
          <Button
            variant="primary"
            size="icon"
            onClick={handleSend}
            disabled={!canSend}
            aria-label={t('import.ai.send')}
          >
            <Send className="w-4 h-4" />
          </Button>
        </div>
      </Card>

      <p className="mt-2 text-xs text-fg-muted leading-relaxed">
        {t('import.ai.disclaimer')}
      </p>
    </AiChatFrame>
  );
}

/** Shared chrome: a back link + the "Import with AI" heading. */
function AiChatFrame({
  onBack,
  children,
}: {
  onBack: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 -ml-1.5 mb-1.5 px-2 py-1 rounded-sm text-xs font-semibold text-fg-muted hover:text-fg hover:bg-surface-sunken transition-colors"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
        {t('import.backToMethods')}
      </button>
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
}: {
  role: LlmChatMessage['role'];
  content: string;
}) {
  const isUser = role === 'user';
  return (
    <div
      className={cn(
        'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words leading-relaxed',
        isUser
          ? 'self-end bg-primary text-primary-fg'
          : 'self-start bg-surface-sunken text-fg',
      )}
    >
      {content}
    </div>
  );
}

function CenteredHint({
  icon,
  text,
}: {
  icon: 'spark' | 'error';
  text: string;
}) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 text-fg-muted">
      {icon === 'spark' ? (
        <Sparkles className="w-6 h-6 text-dividends" />
      ) : (
        <AlertTriangle className="w-6 h-6 text-destructive" />
      )}
      <span className="text-sm max-w-xs leading-relaxed">{text}</span>
    </div>
  );
}
