import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, Loader2 } from 'lucide-react';
import type { ImportPositionMatching } from '../../types';
import { useCreateCsvImport, useUserTimezone } from '../../hooks';
import { Button } from '../ds-primitives/button';
import { Card } from '../ds/Card';
import { ImportStatsStrip } from './ImportStatsStrip';
import { ImportStepper } from './ImportStepper';
import { ImportUploadStep } from './ImportUploadStep';
import { importFileErrorMessage, parseImportFileError } from './importErrors';

interface ImportCsvWizardProps {
  /** Return to the method chooser. */
  onBack: () => void;
}

/**
 * CSV import wizard: Upload → Preview. Parsing/validation/resolution happen
 * synchronously on upload (server-side); the resulting session drives the
 * preview. The confirm → commit handoff and the rich review come in W1.3; the
 * commit status screen in W1.4.
 */
export function ImportCsvWizard({ onBack }: ImportCsvWizardProps) {
  const { t } = useTranslation();
  const journalTz = useUserTimezone();
  const create = useCreateCsvImport();

  const [pickedTz, setPickedTz] = useState<string | null>(null);
  const [matching, setMatching] = useState<ImportPositionMatching>('MERGE');
  const [error, setError] = useState<string | null>(null);

  // The picked timezone wins; until the user picks, fall back to the journal tz
  // (or UTC while settings load) — never a fabricated default the user can't see.
  const timezone = pickedTz ?? journalTz ?? 'UTC';

  // The staged session IS the mutation result — `create.data` is guaranteed
  // present once the upload succeeds (and is also seeded into the query cache
  // for W1.4 re-entry). The full review + its loading/error handling arrive in
  // W1.3; here the upload either succeeds (→ preview) or sets `error`.
  const session = create.data;
  const step = create.isSuccess ? 1 : 0;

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

  const backToUpload = () => {
    create.reset();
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
      ) : step === 0 ? (
        <ImportUploadStep
          timezone={timezone}
          matching={matching}
          onTimezoneChange={setPickedTz}
          onMatchingChange={setMatching}
          onFile={handleFile}
          error={error}
          onError={setError}
        />
      ) : (
        // Interim preview — W1.3 replaces this with the full ImportReview.
        <Card className="p-5">
          {session && (
            <ImportStatsStrip
              stats={[
                {
                  label: t('import.preview.transactionsInFile'),
                  value: session.totalRows,
                },
                {
                  label: t('import.preview.readyToImport'),
                  value: session.totalRows - session.errorCount,
                  tone: 'ok',
                },
                {
                  label: t('import.preview.rowsWithErrors'),
                  value: session.errorCount,
                  tone: session.errorCount > 0 ? 'warn' : undefined,
                },
                {
                  label: t('import.preview.positions'),
                  value: session.symbols.length,
                },
              ]}
            />
          )}
          <p className="text-sm text-fg-muted">{t('import.previewPending')}</p>
          <div className="mt-4">
            <Button variant="ghost" size="sm" onClick={backToUpload}>
              {t('import.replaceFile')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
