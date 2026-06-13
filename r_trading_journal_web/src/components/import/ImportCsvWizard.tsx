import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Loader2 } from 'lucide-react';
import type { ImportPositionMatching } from '../../types';
import {
  queryKeys,
  useCommitImport,
  useCreateCsvImport,
  useDiscardImport,
  useImportSession,
  useUserTimezone,
} from '../../hooks';
import { useDialog } from '../DialogProvider';
import { Card } from '../ds/Card';
import { ImportReview } from './ImportReview';
import { ImportStatusScreen } from './ImportStatusScreen';
import { ImportStepper } from './ImportStepper';
import { ImportUploadStep } from './ImportUploadStep';
import { importFileErrorMessage, parseImportFileError } from './importErrors';

interface ImportCsvWizardProps {
  /** Return to the method chooser. */
  onBack: () => void;
  /** A session id to restore on entry (an in-flight import from a prior visit). */
  restoredSessionId?: string | null;
}

/** Refresh every cache the committed import touched (positions, transactions,
 * balances/NAV + the equity curve, the header bell). */
function invalidateAfterImport(
  queryClient: ReturnType<typeof useQueryClient>,
): void {
  queryClient.invalidateQueries({ queryKey: queryKeys.positions.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all });
  queryClient.invalidateQueries({ queryKey: ['transactions', 'paginated'] });
  queryClient.invalidateQueries({ queryKey: queryKeys.cashflows.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.portfolio.metrics });
  // Imported BUY/SELL transactions change the historical NAV series too.
  queryClient.invalidateQueries({ queryKey: ['portfolio', 'navHistory'] });
  queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
  queryClient.invalidateQueries({ queryKey: queryKeys.batchPrices.all });
}

/**
 * CSV import wizard: Upload → Preview → Import. One session id is the single
 * source of truth — it is set by a fresh upload OR restored from a prior visit,
 * and `useImportSession` drives both the preview and the polled status. Confirm
 * commits asynchronously; a FAILED commit can be retried by re-staging the
 * retained file (user decision), and the staged session is only abandoned when
 * the user explicitly replaces the file or starts a new import.
 */
export function ImportCsvWizard({
  onBack,
  restoredSessionId,
}: ImportCsvWizardProps) {
  const { t } = useTranslation();
  const journalTz = useUserTimezone();
  const queryClient = useQueryClient();
  const dialog = useDialog();
  const create = useCreateCsvImport();
  const commit = useCommitImport();
  const discard = useDiscardImport();

  const [pickedTz, setPickedTz] = useState<string | null>(null);
  const [matching, setMatching] = useState<ImportPositionMatching>('MERGE');
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(
    restoredSessionId ?? null,
  );
  // Kept so a failed commit can be retried without re-picking the file.
  const [retainedFile, setRetainedFile] = useState<File | null>(null);

  // The picked timezone wins; until the user picks, fall back to the journal tz
  // (or UTC while settings load) — never a fabricated default the user can't see.
  const timezone = pickedTz ?? journalTz ?? 'UTC';

  const sessionQuery = useImportSession(sessionId ?? '', !!sessionId);
  const session = sessionQuery.data;
  const status = session?.status;

  // When the commit lands, the imported data is live — refresh the rest of the app.
  useEffect(() => {
    if (status === 'COMMITTED') {
      invalidateAfterImport(queryClient);
    }
  }, [status, queryClient]);

  const handleFile = (file: File) => {
    setError(null);
    setRetainedFile(file);
    create.mutate(
      { file, timezone, positionMatching: matching },
      {
        onSuccess: (created) => setSessionId(created.id),
        onError: (err) =>
          setError(importFileErrorMessage(t, parseImportFileError(err))),
      },
    );
  };

  const handleConfirm = () => {
    if (!sessionId || commit.isPending) return;
    // commit's onSuccess seeds the COMMITTING session into the cache, so the
    // session query flips to the status step and starts polling.
    commit.mutate(sessionId, {
      onError: () => {
        void dialog.error(t('import.commitFailedToast'));
        // The session may now be terminal/gone server-side (409). Re-read it so
        // the wizard reflects the true status instead of a stale preview.
        void queryClient.invalidateQueries({
          queryKey: queryKeys.import.session(sessionId),
        });
      },
    });
  };

  // Clear local state back to a fresh upload (no server call).
  const restart = () => {
    setSessionId(null);
    setRetainedFile(null);
    create.reset();
    commit.reset();
    discard.reset();
    setError(null);
  };

  // Abandon the current session server-side, then restart at upload. Discard is
  // best-effort — the backend 409s harmlessly if the session is no longer
  // discardable (and orphans are GC'd anyway).
  const discardAndRestart = () => {
    if (sessionId) {
      discard.mutate(sessionId);
    }
    restart();
  };

  // Retry a FAILED commit: re-stage the retained file → a fresh preview.
  const retry = () => {
    if (!retainedFile) return;
    const file = retainedFile;
    setSessionId(null);
    create.reset();
    commit.reset();
    handleFile(file);
  };

  const parsing = create.isPending;
  const phase = parsing
    ? 'parsing'
    : !session
      ? sessionId
        ? 'loading'
        : 'upload'
      : status === 'AWAITING_CONFIRMATION'
        ? 'preview'
        : status === 'DISCARDED'
          ? 'upload'
          : 'status';
  const step = phase === 'preview' ? 1 : phase === 'status' ? 2 : 0;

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
          {t('import.csv.title')}
        </h1>
        <p className="text-sm text-fg-muted">{t('import.csv.subtitle')}</p>
      </div>

      <ImportStepper current={step} />

      {phase === 'parsing' ? (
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
      ) : phase === 'upload' ? (
        <ImportUploadStep
          timezone={timezone}
          matching={matching}
          onTimezoneChange={setPickedTz}
          onMatchingChange={setMatching}
          onFile={handleFile}
          error={error}
          onError={setError}
        />
      ) : phase === 'preview' && session ? (
        <ImportReview
          session={session}
          confirming={commit.isPending}
          onConfirm={handleConfirm}
          onReplace={discardAndRestart}
        />
      ) : phase === 'status' && session ? (
        <ImportStatusScreen
          session={session}
          onStartNew={restart}
          onRetry={retainedFile ? retry : undefined}
        />
      ) : (
        // sessionId is set but the session isn't in cache yet (restore in
        // flight). Show a spinner rather than a blank.
        <Card className="p-8">
          <div
            className="flex items-center justify-center min-h-[240px]"
            role="status"
            aria-label={t('common.loading')}
          >
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
          </div>
        </Card>
      )}
    </div>
  );
}
