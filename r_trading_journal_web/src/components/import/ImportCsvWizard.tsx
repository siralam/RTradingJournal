import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Loader2 } from 'lucide-react';
import type { ImportPositionMatching } from '../../types';
import {
  queryKeys,
  useCommitImport,
  useCreateCsvImport,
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
}

/** Refresh every cache the committed import touched (positions, transactions,
 * balances/NAV, the header bell). */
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
 * CSV import wizard: Upload → Preview → Import. Parsing/validation/resolution
 * happen synchronously on upload; confirming commits asynchronously and the
 * status step polls until the session reaches a terminal state. Re-entry restore
 * + the failed-state retained retry arrive in W1.4.
 */
export function ImportCsvWizard({ onBack }: ImportCsvWizardProps) {
  const { t } = useTranslation();
  const journalTz = useUserTimezone();
  const queryClient = useQueryClient();
  const dialog = useDialog();
  const create = useCreateCsvImport();
  const commit = useCommitImport();

  const [pickedTz, setPickedTz] = useState<string | null>(null);
  const [matching, setMatching] = useState<ImportPositionMatching>('MERGE');
  const [error, setError] = useState<string | null>(null);
  // Set once a commit starts — switches the wizard to the polled status step.
  const [statusId, setStatusId] = useState<string | null>(null);

  // The picked timezone wins; until the user picks, fall back to the journal tz
  // (or UTC while settings load) — never a fabricated default the user can't see.
  const timezone = pickedTz ?? journalTz ?? 'UTC';

  // The preview is the upload result; the status step polls the same session.
  const previewSession = create.data;
  const statusQuery = useImportSession(statusId ?? '', !!statusId);
  const statusSession = statusQuery.data;

  // When the commit lands, the imported data is live — refresh the rest of the app.
  useEffect(() => {
    if (statusSession?.status === 'COMMITTED') {
      invalidateAfterImport(queryClient);
    }
  }, [statusSession?.status, queryClient]);

  const phase = statusId ? 'status' : create.isSuccess ? 'preview' : 'upload';
  const step = phase === 'upload' ? 0 : phase === 'preview' ? 1 : 2;

  const handleFile = (file: File) => {
    setError(null);
    create.mutate(
      { file, timezone, positionMatching: matching },
      {
        onError: (err) =>
          setError(importFileErrorMessage(t, parseImportFileError(err))),
      },
    );
  };

  const handleConfirm = () => {
    if (!previewSession || commit.isPending) return;
    commit.mutate(previewSession.id, {
      onSuccess: (committing) => setStatusId(committing.id),
      onError: () => void dialog.error(t('import.commitFailedToast')),
    });
  };

  // Back to a fresh upload (also used by "replace file" and "start a new import").
  const reset = () => {
    setStatusId(null);
    create.reset();
    commit.reset();
    setError(null);
  };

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
      ) : phase === 'preview' && previewSession ? (
        <ImportReview
          session={previewSession}
          confirming={commit.isPending}
          onConfirm={handleConfirm}
          onReplace={reset}
        />
      ) : statusSession ? (
        <ImportStatusScreen session={statusSession} onStartNew={reset} />
      ) : (
        // statusId is set but the session isn't in cache yet (rare — the commit
        // seeds it before this renders). Show a spinner rather than a blank.
        <Card className="p-8">
          <div
            className="flex items-center justify-center min-h-[240px]"
            role="status"
          >
            <Loader2 className="w-7 h-7 text-primary animate-spin" />
          </div>
        </Card>
      )}
    </div>
  );
}
