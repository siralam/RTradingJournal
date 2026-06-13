import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import type { ImportSession } from '../../types';
import { Button, buttonVariants } from '../ds-primitives/button';
import { Card } from '../ds/Card';
import { cn } from '../ds-primitives/utils';

interface ImportStatusScreenProps {
  session: ImportSession;
  /** Reset the wizard back to a fresh upload. */
  onStartNew: () => void;
  /**
   * Retry a FAILED commit by re-staging the retained file (a fresh session →
   * preview). Omitted when the file is no longer in memory (e.g. a restored
   * session) — then only "start a new import" is offered.
   */
  onRetry?: () => void;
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
 * Commit status screen (route-agnostic): in-progress spinner, success summary,
 * or failure. Driven by the polled session status; the user is also notified on
 * completion via the header bell.
 */
export function ImportStatusScreen({
  session,
  onStartNew,
  onRetry,
}: ImportStatusScreenProps) {
  const { t } = useTranslation();

  if (session.status === 'COMMITTING') {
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

  if (session.status === 'FAILED') {
    return (
      <Card className="p-12" role="alert">
        <div className="flex flex-col items-center text-center gap-2">
          <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-destructive-soft text-destructive mb-2">
            <AlertTriangle className="w-5 h-5" />
          </span>
          <div className="text-[17px] font-bold text-fg">
            {t('import.status.failedTitle')}
          </div>
          <div className="text-sm text-fg-muted max-w-md leading-relaxed">
            {t('import.status.failedBody')}
          </div>
          {session.failureReason && (
            <div className="mt-1 text-xs text-fg-muted font-mono">
              {t('import.status.failedCode', { code: session.failureReason })}
            </div>
          )}
          <div className="mt-3.5 flex gap-2.5 flex-wrap justify-center">
            {onRetry && (
              <Button variant="primary" onClick={onRetry}>
                {t('import.status.tryAgain')}
              </Button>
            )}
            <Button
              variant={onRetry ? 'ghost' : 'primary'}
              onClick={onStartNew}
            >
              {t('import.status.startNew')}
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  // COMMITTED — committedCount is set by the backend on success.
  const imported = session.committedCount ?? 0;
  const skipped = session.errorCount;
  const positions = session.symbols.filter((s) => s.action !== null).length;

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
          <Button variant="ghost" onClick={onStartNew}>
            {t('import.status.importMore')}
          </Button>
        </div>
      </div>
    </Card>
  );
}
