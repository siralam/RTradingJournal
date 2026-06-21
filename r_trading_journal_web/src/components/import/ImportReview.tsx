import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Briefcase,
  Check,
  Clock,
  Info,
  Loader2,
  Upload,
} from 'lucide-react';
import type { ImportPositionMatching, ImportSession } from '../../types';
import { Button } from '../ds-primitives/button';
import { CheckboxField } from '../ds/CheckboxField';
import { cn } from '../ds-primitives/utils';
import { ImportCashCallout } from './ImportCashCallout';
import { ImportPreviewTable } from './ImportPreviewTable';
import { ImportStatsStrip } from './ImportStatsStrip';
import { ImportSymbolGroups } from './ImportSymbolGroups';

interface ImportReviewProps {
  session: ImportSession;
  /** True while the commit request is in flight (locks the confirm button). */
  confirming: boolean;
  onConfirm: () => void;
  /** Back to the upload step to replace the file. */
  onReplace: () => void;
  /** Overrides the label of BOTH `onReplace` buttons (presentation only — the
   * action is unchanged). The CSV route keeps the default "Replace file" /
   * "Upload a fixed file"; the AI route — where the fix path is the chat, not a
   * re-upload — passes "Start over". */
  replaceLabel?: string;
  /** Pin the action bar (Confirm / replace) as a sticky footer so it stays
   * visible while the preview scrolls. The AI route renders this inside a fixed-
   * height, internally-scrolling pane (where the bar would otherwise scroll out
   * of reach) and wraps it in a `p-4` container the footer's negative margins
   * align to; the CSV route scrolls the whole page, so it leaves this off. */
  stickyActions?: boolean;
}

function ReviewMeta({
  timezone,
  matching,
}: {
  timezone: string;
  matching: ImportPositionMatching;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 flex-wrap text-xs text-fg-muted mb-3.5">
      <span className="inline-flex items-center gap-1.5">
        <Clock className="w-3.5 h-3.5" />
        {t('import.review.metaTimezone', { tz: timezone })}
      </span>
      <span className="text-fg-disabled">·</span>
      <span className="inline-flex items-center gap-1.5">
        <Briefcase className="w-3.5 h-3.5" />
        {matching === 'CREATE_NEW'
          ? t('import.review.metaMatchingNew')
          : t('import.review.metaMatchingMerge')}
      </span>
    </div>
  );
}

/**
 * Shared preview + confirm step (route-agnostic — the AI route will reuse it).
 * Renders the staged session and gates the commit: when there are error rows the
 * user must opt in to skipping them before confirming. The backend always skips
 * failed rows; this checkbox is the explicit acknowledgement.
 */
export function ImportReview({
  session,
  confirming,
  onConfirm,
  onReplace,
  replaceLabel,
  stickyActions,
}: ImportReviewProps) {
  const { t } = useTranslation();
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [skipErrors, setSkipErrors] = useState(false);

  const { rows, symbols, ignoredColumns } = session;
  // ImportReview only renders for an AWAITING_CONFIRMATION session, where the
  // server guarantees non-null counts — the `?? 0` is a TS narrowing that never
  // fires (not a fabricated 0).
  const totalRows = session.totalRows ?? 0;
  const errorCount = session.errorCount ?? 0;
  const valid = totalRows - errorCount;
  const hasErrors = errorCount > 0;
  const blocked = hasErrors && !skipErrors;
  const willImport = !blocked && valid > 0;

  // "Positions" = groups that will actually become positions: resolved AND with
  // ≥1 clean row. A resolved group whose only rows failed imports nothing, so
  // counting `action !== null` alone over-counts. Same definition the status
  // screen uses, so preview and post-commit counts agree.
  const committable = symbols.filter((s) => (s.validRowCount ?? 0) > 0);
  const newCount = committable.filter((s) => s.action === 'CREATE').length;
  const existingCount = committable.filter((s) => s.action === 'MERGE').length;
  const positionsCount = newCount + existingCount;

  return (
    <div>
      <ImportStatsStrip
        stats={[
          {
            label: t('import.preview.transactionsInFile'),
            value: totalRows,
          },
          {
            label: t('import.preview.readyToImport'),
            value: blocked ? 0 : valid,
            tone: blocked ? undefined : 'ok',
          },
          {
            label: t('import.preview.rowsWithErrors'),
            value: errorCount,
            tone: hasErrors ? 'warn' : undefined,
          },
          { label: t('import.preview.positions'), value: positionsCount },
        ]}
      />

      <ReviewMeta
        timezone={session.timezone}
        matching={session.positionMatching}
      />

      {ignoredColumns.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-md px-3.5 py-3 mb-3.5 text-[12.5px] leading-relaxed bg-surface-sunken text-fg-subtle">
          <Info className="w-4 h-4 shrink-0 mt-px text-fg-muted" />
          <span className="min-w-0">
            <span className="font-bold">
              {t('import.review.ignoredColumnsTitle')}
            </span>{' '}
            {t('import.review.ignoredColumnsBody', {
              columns: ignoredColumns.join(', '),
            })}
          </span>
        </div>
      )}

      {hasErrors && (
        <div
          role="alert"
          className={cn(
            'flex items-start gap-2.5 rounded-md px-3.5 py-3 mb-3.5 text-[12.5px] leading-relaxed',
            skipErrors
              ? 'bg-warning-soft text-warning-fg'
              : 'bg-destructive-soft text-destructive',
          )}
        >
          <AlertTriangle
            className={cn(
              'w-4 h-4 shrink-0 mt-px',
              skipErrors ? 'text-warning' : 'text-destructive',
            )}
          />
          <div className="flex flex-col gap-2.5 min-w-0">
            <span>
              {skipErrors ? (
                <>
                  <span className="font-bold">
                    {t('import.review.skippedNotice', { count: errorCount })}
                  </span>{' '}
                  {t('import.review.skippedNoticeBody')}
                </>
              ) : (
                <>
                  <span className="font-bold">
                    {t('import.review.errorBannerTitle', { count: errorCount })}
                  </span>{' '}
                  {t('import.review.errorBannerBody')}
                </>
              )}
            </span>

            <CheckboxField
              id="import-skip-errors"
              checked={skipErrors}
              onCheckedChange={(v) => setSkipErrors(v === true)}
              title={t('import.review.skipToggle')}
            />

            {!skipErrors && (
              <div>
                <Button variant="primary" size="sm" onClick={onReplace}>
                  <Upload className="w-3.5 h-3.5" />
                  {replaceLabel ?? t('import.review.uploadFixedFile')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {willImport && <ImportCashCallout />}

      <section className="mb-3.5">
        <div className="flex items-baseline gap-2 mb-2.5">
          <h3 className="text-[13px] font-bold text-fg">
            {t('import.review.positionsAfterImport')}
          </h3>
          <span className="text-[11.5px] text-fg-muted">
            {session.positionMatching === 'CREATE_NEW'
              ? t('import.review.positionsHintNew')
              : t('import.review.positionsHintMerge', {
                  newCount,
                  existingCount,
                })}
          </span>
        </div>
        <ImportSymbolGroups symbols={symbols} />
      </section>

      <section className="mb-3.5">
        <div className="flex items-center gap-2.5 mb-2.5">
          <h3 className="text-[13px] font-bold text-fg">
            {t('import.review.transactions')}
          </h3>
          <span className="text-[12px] text-fg-muted">
            {t('import.review.rowsCount', { count: rows.length })}
          </span>
          {hasErrors && (
            <button
              type="button"
              aria-pressed={errorsOnly}
              onClick={() => setErrorsOnly((v) => !v)}
              className={cn(
                'ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-pill text-[11.5px] font-semibold border transition-colors',
                errorsOnly
                  ? 'bg-destructive-soft text-destructive border-transparent'
                  : 'border-border-strong text-fg-subtle hover:bg-surface-sunken',
              )}
            >
              <AlertTriangle className="w-3 h-3" />
              {t('import.review.problemsOnly', { count: errorCount })}
            </button>
          )}
        </div>
        <ImportPreviewTable
          rows={rows}
          totalRows={totalRows}
          errorsOnly={errorsOnly}
          timezone={session.timezone}
        />
      </section>

      <div
        className={cn(
          'flex items-center justify-end gap-2.5 mt-4',
          // Pinned footer for the AI pane: stick to the bottom of its scroll
          // container, span the `p-4` wrapper (negative margins) with an opaque
          // background + top divider so scrolled rows pass under it.
          stickyActions &&
            'sticky bottom-0 -mx-4 -mb-4 px-4 py-3 bg-surface border-t border-border',
        )}
      >
        <span className="mr-auto text-xs text-fg-muted">
          {t('import.review.confirmNote')}
        </span>
        <Button variant="ghost" onClick={onReplace} disabled={confirming}>
          {replaceLabel ?? t('import.replaceFile')}
        </Button>
        <Button
          variant="primary"
          onClick={onConfirm}
          disabled={blocked || confirming || valid === 0}
        >
          {confirming ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {t('import.review.confirming')}
            </>
          ) : (
            <>
              <Check className="w-4 h-4" />
              {t('import.review.confirm', { count: valid })}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
