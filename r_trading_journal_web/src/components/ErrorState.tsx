import { useTranslation } from 'react-i18next';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './ds-primitives/button';
import { cn } from './ds-primitives/utils';

interface ErrorStateProps {
  /** Retry handler — renders a "Try again" button when provided. */
  onRetry?: () => void;
  /** Override the generic title (defaults to the app-wide error copy). */
  title?: string;
  /** Override the generic description. */
  description?: string;
  /**
   * Optional short, user-safe reference shown in a mono pill (e.g. "Error · 503").
   * The call site fully owns this string — pass it only when it is safe to show
   * (no leaked internals). See `errorReferenceCode` for a ready-made deriver.
   */
  code?: string;
  /** Drop the card chrome when rendered inside a table cell / existing card. */
  inTable?: boolean;
  className?: string;
}

/**
 * App-wide placeholder for a failed data load: error figure + generic copy +
 * an optional retry button. Reuses the design-system `.ds-pstate` styling so it
 * matches the empty / no-match placeholders. The copy is feature-agnostic on
 * purpose (one message reused everywhere) — pass `title`/`description` only when
 * a screen genuinely needs a more specific message.
 */
export function ErrorState({
  onRetry,
  title,
  description,
  code,
  inTable,
  className,
}: ErrorStateProps) {
  const { t } = useTranslation();
  return (
    <div
      className={cn('ds-pstate', inTable && 'ds-pstate--in-table', className)}
    >
      <div className="ds-pstate-figure ds-pstate-figure--error">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <div className="ds-pstate-title">
        {title ?? t('errors.loadFailedTitle')}
      </div>
      <div className="ds-pstate-sub">
        {description ?? t('errors.loadFailedDesc')}
      </div>
      {code && <div className="ds-pstate-code">{code}</div>}
      {onRetry && (
        <div className="ds-pstate-actions">
          <Button
            variant="primary"
            size="sm"
            className="gap-1.5"
            onClick={onRetry}
          >
            <RefreshCw className="h-4 w-4" />
            {t('errors.tryAgain')}
          </Button>
        </div>
      )}
    </div>
  );
}
