import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check } from 'lucide-react';
import type { ImportRow } from '../../types';
import { formatDecimal } from '../../utils/decimal';
import { keepVisible } from '../../utils/masking';
import { formatDate, formatTime } from '../../utils/datetime';
import { Pill } from '../ds/Pill';
import { cn } from '../ds-primitives/utils';
import { importRowErrorMessage } from './importErrors';

interface ImportPreviewTableProps {
  /** The capped preview rows (failed first, then valid — backend-ordered). */
  rows: ImportRow[];
  /** True total parsed rows (for the "showing first N of M" note). */
  totalRows: number;
  /** Show only rows that have errors. */
  errorsOnly: boolean;
  /** The session's import timezone — dates are stored as UTC instants but were
   * entered in this zone, so the preview shows them back in it (the same value
   * the user typed in the file), not in UTC. */
  timezone: string;
}

/**
 * Show the staged date back in the import timezone (it is stored as a UTC
 * instant). Date-only rows are anchored at noon (12:00) in that zone by the
 * backend (ADR-41), so for those we show just the date — matching what the user
 * typed; a row that carried an explicit time shows the time too.
 */
function formatRowDate(iso: string, timezone: string): string {
  const time = formatTime(iso, timezone);
  return time === '12:00'
    ? formatDate(iso, timezone)
    : `${formatDate(iso, timezone)} ${time}`;
}

function SideBadge({ type }: { type: ImportRow['type'] }) {
  const { t } = useTranslation();
  if (type === 'BUY')
    return <Pill variant="success">{t('import.table.buy')}</Pill>;
  if (type === 'SELL')
    return <Pill variant="destructive">{t('import.table.sell')}</Pill>;
  return <Pill variant="neutral">--</Pill>;
}

function num(value: Parameters<typeof formatDecimal>[0]): string {
  // Import staging surface: the preview echoes what the uploaded file already
  // shows on screen, so amounts stay visible like form inputs do.
  return keepVisible(formatDecimal(value, { maxDp: 8 }));
}

function PreviewRow({ row, timezone }: { row: ImportRow; timezone: string }) {
  const { t } = useTranslation();
  const hasError = row.errors.length > 0;
  const date = row.date ? formatRowDate(row.date, timezone) : '--';

  return (
    <Fragment>
      <tr className={hasError ? 'bg-destructive-soft' : ''}>
        <td
          className={cn(
            'px-3 py-2 border-b border-border font-mono text-[11px]',
            hasError ? 'text-destructive font-bold' : 'text-fg-disabled',
          )}
        >
          {row.rowNumber}
        </td>
        <td className="px-3 py-2 border-b border-border font-mono whitespace-nowrap">
          {date}
        </td>
        <td className="px-3 py-2 border-b border-border font-mono font-semibold">
          {row.symbol ?? '--'}
        </td>
        <td className="px-3 py-2 border-b border-border">
          <SideBadge type={row.type} />
        </td>
        <td className="px-3 py-2 border-b border-border text-right font-mono tabular-nums">
          {num(row.quantity)}
        </td>
        <td className="px-3 py-2 border-b border-border text-right font-mono tabular-nums">
          {num(row.price)}
        </td>
        <td className="px-3 py-2 border-b border-border text-right font-mono tabular-nums text-fg-muted">
          {num(row.fees)}
        </td>
        <td className="px-3 py-2 border-b border-border text-fg-muted">
          {row.currency ?? '--'}
        </td>
        <td className="px-3 py-2 border-b border-border text-fg-muted">
          {row.assetType ? row.assetType.toLowerCase() : '--'}
        </td>
        <td className="px-3 py-2 border-b border-border text-fg-muted max-w-[200px] truncate">
          {row.remarks ?? ''}
        </td>
      </tr>
      {hasError && (
        <tr>
          <td
            colSpan={10}
            className="px-3 pb-2 pl-10 border-b border-border bg-destructive-soft text-destructive text-[11.5px]"
          >
            <span className="font-semibold">
              {t('import.table.errorPrefix')}
            </span>
            {' — '}
            {row.errors.map((e) => importRowErrorMessage(t, e)).join(' · ')}
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function GroupLabel({
  tone,
  children,
}: {
  tone: 'error' | 'ok';
  children: React.ReactNode;
}) {
  return (
    <tr>
      <td
        colSpan={10}
        className={cn(
          'px-3 py-1.5 border-b border-border text-[10.5px] font-bold uppercase tracking-wide',
          tone === 'error'
            ? 'bg-destructive-soft text-destructive'
            : 'bg-surface-sunken text-fg-muted',
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          {tone === 'error' ? (
            <AlertTriangle className="w-3 h-3" />
          ) : (
            <Check className="w-3 h-3" />
          )}
          {children}
        </span>
      </td>
    </tr>
  );
}

const HEADER_CLASS =
  'sticky top-0 z-[1] bg-surface-sunken px-3 py-2.5 border-b border-border text-left text-[10.5px] font-semibold uppercase tracking-wide text-fg-muted whitespace-nowrap';

/**
 * The staged-transaction preview table. Error rows are pinned first (backend
 * order) with a reason line under each; a section label separates them from the
 * valid rows. `errorsOnly` filters to the problem rows.
 */
export function ImportPreviewTable({
  rows,
  totalRows,
  errorsOnly,
  timezone,
}: ImportPreviewTableProps) {
  const { t } = useTranslation();
  const errorRows = rows.filter((r) => r.errors.length > 0);
  const validRows = rows.filter((r) => r.errors.length === 0);
  const showSectionLabels =
    !errorsOnly && errorRows.length > 0 && validRows.length > 0;
  const hiddenCount = totalRows - rows.length;

  return (
    <div className="overflow-auto max-h-[440px] rounded-md border border-border">
      <table className="w-full border-collapse text-[12.5px]">
        <thead>
          <tr>
            <th className={cn(HEADER_CLASS, 'w-8')}>{t('import.table.row')}</th>
            <th className={HEADER_CLASS}>{t('import.table.date')}</th>
            <th className={HEADER_CLASS}>{t('import.table.symbol')}</th>
            <th className={HEADER_CLASS}>{t('import.table.side')}</th>
            <th className={cn(HEADER_CLASS, 'text-right')}>
              {t('import.table.quantity')}
            </th>
            <th className={cn(HEADER_CLASS, 'text-right')}>
              {t('import.table.price')}
            </th>
            <th className={cn(HEADER_CLASS, 'text-right')}>
              {t('import.table.cost')}
            </th>
            <th className={HEADER_CLASS}>{t('import.table.currency')}</th>
            <th className={HEADER_CLASS}>{t('import.table.asset')}</th>
            <th className={HEADER_CLASS}>{t('import.table.remarks')}</th>
          </tr>
        </thead>
        <tbody>
          {showSectionLabels && (
            <GroupLabel tone="error">
              {t('import.review.needsAttention', { count: errorRows.length })}
            </GroupLabel>
          )}
          {errorRows.map((row) => (
            <PreviewRow key={row.rowNumber} row={row} timezone={timezone} />
          ))}
          {showSectionLabels && (
            <GroupLabel tone="ok">
              {t('import.review.readyRows', { count: validRows.length })}
            </GroupLabel>
          )}
          {!errorsOnly &&
            validRows.map((row) => (
              <PreviewRow key={row.rowNumber} row={row} timezone={timezone} />
            ))}
        </tbody>
      </table>
      {hiddenCount > 0 && !errorsOnly && (
        <div className="px-3 py-2 bg-surface-sunken border-t border-border text-[11.5px] text-fg-muted">
          {t('import.review.capNote', { shown: rows.length, total: totalRows })}
        </div>
      )}
    </div>
  );
}
