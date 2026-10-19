import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Calendar,
  Clock,
  Flag,
  Infinity as InfinityIcon,
  Pencil,
  Trash2,
} from 'lucide-react';
import { RecurringCashflow, Tag } from '../../types';
import { Card, Pill } from '../ds';
import { TagDisplay } from '../TagDisplay';
import { CashflowTypeChip } from './CashflowTypeChip';
import {
  frequencyLabel,
  endConditionDisplay,
} from '../../utils/recurringDisplay';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface RecurringCashflowCardProps {
  recurring: RecurringCashflow;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for one recurring-cashflow template — the stacked equivalent of a
 * desktop `RecurringCashflowTable` row. Row 1: type chip (+ inactive badge,
 * since there is no Status column on mobile) and the signed amount. Row 2: the
 * remark (wraps before the always-visible edit/delete actions on its right).
 * Tags follow; a 3-cell stat strip (Frequency · Starts · Ends) anchors the foot.
 */
export const RecurringCashflowCard = memo(function RecurringCashflowCard({
  recurring: rec,
  tags,
  onEdit,
  onDelete,
}: RecurringCashflowCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const isInflow = rec.type === 'DEPOSIT' || rec.type === 'PROFIT';
  const signed = isInflow ? rec.amount : rec.amount.negated();
  const hasTags = rec.tags.length > 0;

  // Compact frequency word; the interval is conveyed by the desktop sub-line,
  // but on the stat strip we keep it to the unit word (+ "×N" when interval>1).
  const freqValue =
    rec.interval === 1
      ? frequencyLabel(rec, t)
      : `${frequencyLabel(rec, t)} ×${rec.interval}`;

  // Same shared end-condition decision as the desktop table (single source of
  // truth) — only the chrome (stat cell vs pill) differs.
  const end = endConditionDisplay(rec, t, tz);
  const EndsIcon = end.kind === 'never' ? InfinityIcon : Flag;

  return (
    <Card flush className="overflow-hidden">
      <div className="px-4 pb-3 pt-3.5">
        {/* Row 1: type chip (+ inactive) on the left, signed amount on the right. */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CashflowTypeChip type={rec.type} />
            {!rec.isActive && (
              <Pill variant="neutral">{t('recurring.inactive')}</Pill>
            )}
          </div>
          <span
            className={cn(
              'shrink-0 text-[18px] font-bold leading-tight tracking-[-0.01em] tabular-nums',
              isInflow ? 'fg-price-up' : 'fg-price-down',
            )}
          >
            {mask(
              formatCurrency(signed, rec.currency, { showPositiveSign: true }),
            )}
          </span>
        </div>

        {/* Row 2: remark (NOT bold; wraps before the actions) + edit/delete. The
            remark is flex-1/min-w-0 so a long one breaks onto a second line when
            it reaches the shrink-0 action buttons rather than colliding. */}
        <div className="mt-2.5 flex items-start justify-between gap-3">
          <span
            className={cn(
              'min-w-0 flex-1 break-words text-[14px] leading-snug',
              rec.remarks ? 'text-fg' : 'italic text-fg-muted',
            )}
          >
            {rec.remarks || t('common.noRemark')}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="ds-row-action"
              onClick={onEdit}
              title={t('common.edit')}
              aria-label={t('common.edit')}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="ds-row-action ds-row-action--danger"
              onClick={onDelete}
              title={t('common.delete')}
              aria-label={t('common.delete')}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {hasTags && (
          <div className="mt-2.5">
            <TagDisplay tags={tags} selectedTagIds={rec.tags} maxVisible={6} />
          </div>
        )}
      </div>

      {/* Stat strip: Frequency · Starts · Ends. */}
      <div className="flex items-stretch border-t border-border bg-surface-sunken">
        <StatCell
          icon={<Clock className="h-3 w-3" />}
          label={t('recurring.frequency')}
          value={freqValue}
        />
        <StatCell
          icon={<Calendar className="h-3 w-3" />}
          label={t('recurring.startsLabel')}
          value={formatDate(rec.startDate, tz)}
          numeric
        />
        <StatCell
          icon={<EndsIcon className="h-3 w-3" />}
          label={t('recurring.endsLabel')}
          value={end.label}
          title={end.title}
          muted={end.kind === 'never'}
          numeric={end.kind === 'date'}
        />
      </div>
    </Card>
  );
});

function StatCell({
  icon,
  label,
  value,
  title,
  muted,
  numeric,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  title?: string;
  muted?: boolean;
  numeric?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 border-r border-border px-3.5 py-2.5 last:border-r-0">
      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.07em] text-fg-muted">
        <span className="shrink-0 opacity-80">{icon}</span>
        {label}
      </span>
      <span
        title={title}
        className={cn(
          'truncate text-[12.5px] font-medium',
          muted ? 'text-fg-muted' : 'text-fg-subtle',
          numeric && 'tabular-nums',
        )}
      >
        {value}
      </span>
    </div>
  );
}
