import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import type { ImportSession } from '../../types';
import { Button, buttonVariants } from '../ds-primitives/button';
import { Card } from '../ds/Card';
import { cn } from '../ds-primitives/utils';
import { importFailureMessage } from './importErrors';

interface ImportStatusScreenProps {
  session: ImportSession;
  /** Discard the current session and return to the chooser — the only reset
   * from a failed state (re-uploading is discard + a fresh upload). */
  onDiscard: () => void;
  /** Clear the finished session and start a new import (COMMITTED only). */
  onImportMore: () => void;
  /** True while the discard request is in flight (disables the discard button). */
  discarding?: boolean;
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[20px] font-bold tabular-nums">{value}</span>
      <span className="text-[11px] text-fg-muted">{label}</span>
    </div>
  );
}

const linkBtn = (variant: 'primary' | 'ghost') =>
  cn(buttonVariants({ variant }), 'no-underline');

/**
 * Full-card status screen for every non-preview server state (route-agnostic):
 * VALIDATING / COMMITTING spinners, the COMMITTED success summary, and the
 * failed screen shared by VALIDATION_FAILED + commit FAILED. Driven purely by
 * the polled session status — there is no client-only progress to diverge from.
 */
export function ImportStatusScreen({
  session,
  onDiscard,
  onImportMore,
  discarding,
}: ImportStatusScreenProps) {
  const { t } = useTranslation();
  const { status } = session;

  if (status === 'VALIDATING') {
    return (
      <Card className="p-12" role="status" aria-busy="true">
        <div className="flex flex-col items-center text-center gap-2">
          <Loader2 className="w-10 h-10 text-primary animate-spin mb-2" />
          <div className="text-[17px] font-bold text-fg">
            {t('import.status.validatingTitle')}
          </div>
          <div className="text-sm text-fg-muted max-w-md leading-relaxed">
            {t('import.status.validatingBody')}
          </div>
          <div className="mt-3.5">
            <Link to="/" className={linkBtn('ghost')}>
              {t('nav.dashboard')}
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  if (status === 'COMMITTING') {
    return (
      <Card className="p-12" role="status" aria-busy="true">
        <div className="flex flex-col items-center text-center gap-2">
          <Loader2 className="w-10 h-10 text-primary animate-spin mb-2" />
          <div className="text-[17px] font-bold text-fg">
            {t('import.status.committingTitle')}
          </div>
          <div className="text-sm text-fg-muted max-w-md leading-relaxed">
            {t('import.status.committingBody')}
          </div>
          <div className="mt-3.5">
            <Link to="/" className={linkBtn('ghost')}>
              {t('nav.dashboard')}
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  if (status === 'FAILED' || status === 'VALIDATION_FAILED') {
    return (
      <Card className="p-12" role="alert">
        <div className="flex flex-col items-center text-center gap-2">
          <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-destructive-soft text-destructive mb-2">
            <AlertTriangle className="w-5 h-5" />
          </span>
          <div className="text-[17px] font-bold text-fg">
            {status === 'VALIDATION_FAILED'
              ? t('import.status.validationFailedTitle')
              : t('import.status.failedTitle')}
          </div>
          <div className="text-sm text-fg-muted max-w-md leading-relaxed">
            {importFailureMessage(t, session.failureReason)}
          </div>
          {session.failureReason && (
            <div className="mt-1 text-xs text-fg-muted font-mono">
              {t('import.status.failedCode', { code: session.failureReason })}
            </div>
          )}
          <div className="mt-3.5 flex gap-2.5 flex-wrap justify-center">
            <Button variant="primary" onClick={onDiscard} disabled={discarding}>
              {t('import.status.discardAndStartOver')}
            </Button>
            <Link to="/" className={linkBtn('ghost')}>
              {t('nav.dashboard')}
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  // Only a genuine COMMITTED session renders the success card — never an
  // unmodelled status (e.g. a DISCARDED poll from another tab), which would
  // otherwise show a fabricated "0 imported" success. committedCount is the real
  // count the backend sets on success.
  if (status !== 'COMMITTED') return null;
  const imported = session.committedCount ?? 0;
  const skipped = session.errorCount ?? 0;
  // Positions actually created/merged = resolved groups that had ≥1 clean row.
  // A group whose only rows failed (e.g. MSFT with a single invalid row)
  // resolves but imports nothing, so `action !== null` alone over-counts.
  // Legacy fallback: sessions committed before `validRowCount` shipped have it
  // absent on every symbol — counting `> 0` would wrongly read "0 positions" on
  // a historically-correct audit record, so fall back to the resolved-group
  // count for those (never a fabricated 0 for an unknown).
  const hasValidRowData = session.symbols.some(
    (s) => s.validRowCount !== undefined,
  );
  const positions = session.symbols.filter((s) =>
    hasValidRowData
      ? s.action !== null && (s.validRowCount ?? 0) > 0
      : s.action !== null,
  ).length;

  return (
    <Card className="p-12" role="status">
      <div className="flex flex-col items-center text-center gap-2">
        <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-success-soft text-success mb-2">
          <Check className="w-6 h-6" />
        </span>
        <div className="text-[17px] font-bold text-fg">
          {t('import.status.committedTitle')}
        </div>
        <div className="text-sm text-fg-muted max-w-md leading-relaxed">
          {t('import.status.committedBody', { count: imported })}
          {skipped > 0 &&
            ' ' + t('import.status.skippedSuffix', { count: skipped })}
        </div>
        <div className="flex gap-6 my-4">
          <Stat value={imported} label={t('import.status.statTransactions')} />
          <Stat value={positions} label={t('import.status.statPositions')} />
        </div>
        <div className="flex gap-2.5 flex-wrap justify-center">
          <Link to="/positions" className={linkBtn('primary')}>
            {t('import.status.viewPositions')}
          </Link>
          <Link to="/transactions" className={linkBtn('ghost')}>
            {t('import.status.viewTransactions')}
          </Link>
          <Button variant="ghost" onClick={onImportMore}>
            {t('import.status.importMore')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
