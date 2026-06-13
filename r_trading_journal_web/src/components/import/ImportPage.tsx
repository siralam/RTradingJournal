import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useLatestImportSession } from '../../hooks';
import { useIsMobile } from '../ds-primitives/use-mobile';
import { ImportChooserDialog } from './ImportChooserDialog';
import { ImportCsvWizard } from './ImportCsvWizard';
import { ImportMobileGuard } from './ImportMobileGuard';

type ImportMethod = 'none' | 'csv';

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

/**
 * The `/import` route. On entry it checks for an in-flight import (the latest
 * actionable session) and, if found, jumps straight into the CSV wizard
 * restored to it — so an upload or commit started in a prior visit resumes
 * instead of showing a fresh chooser. Otherwise the CSV/AI method chooser is
 * shown over a dimmed landing. Desktop-only (a mobile guard replaces the flow
 * below the breakpoint).
 */
export function ImportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const latestQuery = useLatestImportSession();
  const [method, setMethod] = useState<ImportMethod>('none');
  const [restoredId, setRestoredId] = useState<string | null>(null);
  const [restoreHandled, setRestoreHandled] = useState(false);

  // Restore once, after a FRESH latest-session fetch settles (not merely when a
  // stale cache is present — the query uses staleTime 0, so we wait for the
  // mount refetch to finish before deciding). Only CSV sessions are restorable
  // here (the AI route is not built yet).
  const { isFetching, isFetched, data: latest } = latestQuery;
  useEffect(() => {
    if (restoreHandled || isFetching || !isFetched) return;
    if (latest && latest.source === 'CSV') {
      setRestoredId(latest.id);
      setMethod('csv');
    }
    setRestoreHandled(true);
  }, [restoreHandled, isFetching, isFetched, latest]);

  if (isMobile) {
    return <ImportMobileGuard />;
  }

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

  return (
    <>
      {method === 'csv' ? (
        <ImportCsvWizard
          // Remount on a different restored id so the wizard's initial-state
          // capture of restoredSessionId can never go stale.
          key={restoredId ?? 'new'}
          restoredSessionId={restoredId}
          onBack={() => {
            setMethod('none');
            setRestoredId(null);
          }}
        />
      ) : (
        <ImportLandingGhost />
      )}

      <ImportChooserDialog
        open={method === 'none'}
        onCancel={() => navigate('/')}
        onPickCsv={() => setMethod('csv')}
        // onPickAi intentionally omitted — the AI route is not built yet (W1).
      />
    </>
  );
}
