import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Loader2 } from 'lucide-react';
import type { ImportPositionMatching } from '../../types';
import {
  queryKeys,
  useCommitImport,
  useCreateCsvImport,
  useDiscardImport,
  useImportSession,
  useLatestImportSession,
  useUserTimezone,
} from '../../hooks';
import { useIsMobile } from '../ds-primitives/use-mobile';
import { useDialog } from '../DialogProvider';
import { ApiError } from '../../utils/api';
import { Card } from '../ds/Card';
import { AiImportChat } from './AiImportChat';
import { ImportChooserDialog } from './ImportChooserDialog';
import { ImportMobileGuard } from './ImportMobileGuard';
import { ImportReview } from './ImportReview';
import { ImportStatusScreen } from './ImportStatusScreen';
import { ImportStepper } from './ImportStepper';
import { ImportUploadStep } from './ImportUploadStep';
import { importFileErrorMessage, parseImportFileError } from './importErrors';
import { invalidateAfterImport } from './invalidateAfterImport';

/** Dimmed skeleton shown behind the method chooser (matches the design landing). */
function ImportLandingGhost() {
  return (
    <div aria-hidden className="grid gap-3.5 opacity-50 pointer-events-none">
      <div className="h-16 rounded-lg bg-surface-sunken" />
      <div className="grid grid-cols-3 gap-3.5">
        <div className="h-24 rounded-lg bg-surface-sunken" />
        <div className="h-24 rounded-lg bg-surface-sunken" />
        <div className="h-24 rounded-lg bg-surface-sunken" />
      </div>
      <div className="h-72 rounded-lg bg-surface-sunken" />
    </div>
  );
}

function CenterSpinner() {
  const { t } = useTranslation();
  return (
    <Card className="p-8">
      <div
        className="flex items-center justify-center min-h-[240px]"
        role="status"
        aria-label={t('common.loading')}
      >
        <Loader2 className="w-7 h-7 text-primary animate-spin" />
      </div>
    </Card>
  );
}

/**
 * The `/import` route — a SINGLE page driven purely by the server session.
 * There is no client method toggle and no "back" button: whatever non-terminal
 * session the server holds decides the screen (Validating → Preview / Failed →
 * Committing → Done), and the ONLY reset from a work-in-progress state is
 * Discard. The chooser appears only when the user has no work in progress.
 * Desktop-only (a mobile guard replaces the flow below the breakpoint).
 */
export function ImportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const journalTz = useUserTimezone();
  const queryClient = useQueryClient();
  const dialog = useDialog();

  const latestQuery = useLatestImportSession();
  const create = useCreateCsvImport();
  const commit = useCommitImport();
  const discard = useDiscardImport();

  // The session id currently in view. Restored from the latest non-terminal
  // session on entry, or set by a fresh upload. Once set it drives the screen
  // (surviving `latest` refetches) until the user discards or imports more.
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  // The active AI chat session (source=AI). Kept separate from the CSV
  // `activeSessionId` so the two flows route independently; both are still bound
  // by the single shared server-side WIP.
  const [aiSessionId, setAiSessionId] = useState<string | null>(null);
  const [restoreHandled, setRestoreHandled] = useState(false);
  // Pre-session client step: which method the user picked from the chooser.
  // 'ai' opens the AI chat (a server session is created on the first message).
  const [picked, setPicked] = useState<'none' | 'csv' | 'ai'>('none');
  const [pickedTz, setPickedTz] = useState<string | null>(null);
  const [matching, setMatching] = useState<ImportPositionMatching>('MERGE');
  const [uploadError, setUploadError] = useState<string | null>(null);

  const timezone = pickedTz ?? journalTz ?? 'UTC';

  // Deep-link: `/import?method=ai` (e.g. the dashboard first-run "Import with AI"
  // card) pre-selects the AI flow so the user lands in the chat instead of the
  // method chooser. Consumed once, then cleared so a refresh/back never
  // re-triggers it (mirrors `useAddDialogTrigger` in App.tsx). This is an
  // alternate trigger for the same `picked='ai'` state the chooser sets on click.
  //
  // Single-WIP safety rests on two things, not just the precedence ordering: (1)
  // until `restoreHandled` flips, the loading gate below returns a spinner — so
  // `picked='ai'` can never win a render before the restored session settles; (2)
  // once settled, a restored CSV (`activeSessionId`) or AI (`aiSessionId`) session
  // takes precedence in the render branches below. `picked` is durable, but every
  // path that clears a restored session also resets it (resetToChooser / the
  // vanished-session fallback), so the deep-link intent never leaks past its session.
  useEffect(() => {
    if (searchParams.get('method') === 'ai') {
      setPicked('ai');
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Restore once, after a FRESH latest fetch settles (staleTime 0 → wait for the
  // mount refetch). A non-terminal session becomes the active session.
  const { isFetching, isFetched, data: latest } = latestQuery;
  useEffect(() => {
    if (restoreHandled || isFetching || !isFetched) return;
    // An AI chat session routes to its own resumable view; everything else is
    // the CSV flow.
    if (latest?.source === 'AI') setAiSessionId(latest.id);
    else if (latest) setActiveSessionId(latest.id);
    setRestoreHandled(true);
  }, [restoreHandled, isFetching, isFetched, latest]);

  const sessionQuery = useImportSession(
    activeSessionId ?? '',
    !!activeSessionId,
  );
  const session = sessionQuery.data;
  const status = session?.status;

  // When the commit lands, the imported data is live — refresh the rest of the app.
  useEffect(() => {
    if (status === 'COMMITTED') invalidateAfterImport(queryClient);
  }, [status, queryClient]);

  // The active session vanished server-side (GC'd → query error) or was
  // discarded elsewhere (e.g. another tab → status DISCARDED) → fall back to the
  // chooser rather than rendering a stale/terminal session.
  useEffect(() => {
    if (activeSessionId && (sessionQuery.isError || status === 'DISCARDED')) {
      setActiveSessionId(null);
      setPicked('none');
    }
  }, [activeSessionId, sessionQuery.isError, status]);

  const handleFile = (file: File) => {
    setUploadError(null);
    create.mutate(
      { file, timezone, positionMatching: matching },
      {
        onSuccess: (created) => setActiveSessionId(created.id),
        onError: async (err) => {
          // Single-WIP race: the user already has an unfinished import — resync
          // to it instead of showing an error.
          if (
            err instanceof ApiError &&
            (err.details as { errorCode?: string } | null)?.errorCode ===
              'IMPORT_SESSION_EXISTS'
          ) {
            const { data } = await latestQuery.refetch();
            if (data) setActiveSessionId(data.id);
            return;
          }
          setUploadError(importFileErrorMessage(t, parseImportFileError(err)));
        },
      },
    );
  };

  const handleConfirm = () => {
    if (!activeSessionId || commit.isPending) return;
    commit.mutate(activeSessionId, {
      onError: () => {
        void dialog.error(t('import.commitFailedToast'));
        // The session may now be terminal/gone server-side (409). Re-read it so
        // the screen reflects the true status instead of a stale preview.
        void queryClient.invalidateQueries({
          queryKey: queryKeys.import.session(activeSessionId),
        });
      },
    });
  };

  // Return to a fresh chooser without a server call (COMMITTED → import more).
  const resetToChooser = () => {
    setActiveSessionId(null);
    setPicked('none');
    setPickedTz(null);
    setUploadError(null);
    create.reset();
    commit.reset();
    discard.reset();
  };

  // Leave the AI flow → back to the chooser. Any session was already discarded
  // by AiImportChat's "Start over"; re-read `latest` so a discarded session can
  // never mis-restore on re-entry (mirrors the CSV discard).
  const handleAiExit = () => {
    setAiSessionId(null);
    setPicked('none');
    void queryClient.invalidateQueries({ queryKey: queryKeys.import.latest });
  };

  // A fresh AI send 409'd — the user already has a work-in-progress import (its
  // own AI chat from another tab, or a CSV session). Resync to the real one
  // instead of stranding them (mirrors the CSV single-WIP resync in handleFile).
  const handleAiSessionConflict = async () => {
    const { data } = await latestQuery.refetch();
    if (data?.source === 'AI') {
      setPicked('none');
      setAiSessionId(data.id);
    } else if (data) {
      setAiSessionId(null);
      setPicked('none');
      setActiveSessionId(data.id);
    } else {
      handleAiExit();
    }
  };

  // Abandon the current session server-side, then reset to the chooser. The only
  // escape from any work-in-progress state. Optimistic (instant reset); if the
  // discard actually fails, the WIP session still exists server-side, so warn the
  // user and restore it rather than leaving them at a chooser that will 409 their
  // next upload.
  const discardAndReset = () => {
    const id = activeSessionId;
    resetToChooser();
    if (!id) return;
    discard.mutate(id, {
      onError: async () => {
        void dialog.error(t('import.discardFailedToast'));
        const { data } = await latestQuery.refetch();
        if (data) setActiveSessionId(data.id);
      },
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: queryKeys.import.latest }),
    });
  };

  if (isMobile) return <ImportMobileGuard />;
  if (!restoreHandled) {
    return (
      <div
        className="flex items-center justify-center min-h-[40vh]"
        role="status"
        aria-label={t('common.loading')}
      >
        <Loader2 className="w-7 h-7 text-primary animate-spin" />
      </div>
    );
  }

  // ── A session is active → the screen is a pure function of its status ───────
  if (activeSessionId) {
    const step =
      status === 'AWAITING_CONFIRMATION'
        ? 1
        : status === 'COMMITTING' ||
            status === 'COMMITTED' ||
            status === 'FAILED'
          ? 2
          : 0;
    return (
      <CsvFlowFrame step={step}>
        {!session ? (
          <CenterSpinner />
        ) : status === 'AWAITING_CONFIRMATION' ? (
          <ImportReview
            session={session}
            confirming={commit.isPending}
            onConfirm={handleConfirm}
            onReplace={discardAndReset}
          />
        ) : (
          <ImportStatusScreen
            session={session}
            onDiscard={discardAndReset}
            onImportMore={resetToChooser}
            discarding={discard.isPending}
          />
        )}
      </CsvFlowFrame>
    );
  }

  // ── AI chat (resumed session or a fresh pick) ───────────────────────────────
  if (aiSessionId || picked === 'ai') {
    return (
      <AiImportChat
        sessionId={aiSessionId}
        onSessionCreated={setAiSessionId}
        onSessionConflict={handleAiSessionConflict}
        onExit={handleAiExit}
      />
    );
  }

  // ── No active session → the upload step or the chooser ──────────────────────

  if (picked === 'csv') {
    return (
      <CsvFlowFrame
        step={0}
        onBack={() => {
          setPicked('none');
          setUploadError(null);
        }}
      >
        {create.isPending ? (
          <Card className="p-8">
            <div className="flex flex-col items-center justify-center gap-3 min-h-[240px]">
              <Loader2 className="w-7 h-7 text-primary animate-spin" />
              <span className="text-sm font-semibold text-fg">
                {t('import.upload.parsing', {
                  name: create.variables?.file.name,
                })}
              </span>
              <span className="text-xs text-fg-muted">
                {t('import.upload.parsingSub')}
              </span>
            </div>
          </Card>
        ) : (
          <ImportUploadStep
            timezone={timezone}
            matching={matching}
            onTimezoneChange={setPickedTz}
            onMatchingChange={setMatching}
            onFile={handleFile}
            error={uploadError}
            onError={setUploadError}
          />
        )}
      </CsvFlowFrame>
    );
  }

  return (
    <>
      <ImportLandingGhost />
      <ImportChooserDialog
        open
        onCancel={() => navigate('/')}
        onPickCsv={() => setPicked('csv')}
        onPickAi={() => setPicked('ai')}
      />
    </>
  );
}

/** Shared CSV-flow chrome: the title, the stepper, and an optional pre-session
 * "back to methods" link (shown only on the upload step, where no server session
 * exists yet — so it can never diverge from server state). */
function CsvFlowFrame({
  step,
  onBack,
  children,
}: {
  step: number;
  onBack?: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div>
      {onBack && (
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
          {t('import.csv.title')}
        </h1>
        <p className="text-sm text-fg-muted">{t('import.csv.subtitle')}</p>
      </div>
      <ImportStepper current={step} />
      {children}
    </div>
  );
}
