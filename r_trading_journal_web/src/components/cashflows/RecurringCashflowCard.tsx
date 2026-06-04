import { useTranslation } from 'react-i18next';
import { Clock, Pencil, Trash2 } from 'lucide-react';
import { RecurringCashflow, Tag } from '../../types';
import { Card } from '../ds';
import { TagDisplay } from '../TagDisplay';
import { CashflowTypeChip } from './CashflowTypeChip';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';

interface RecurringCashflowCardProps {
  recurring: RecurringCashflow;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * One recurring-cashflow template, rendered as a design-system card. Type chip +
 * signed amount (own currency, toned by direction) lead; the schedule lines
 * (frequency · start · end) and any remarks / tags follow; edit + delete anchor
 * the right. Mirrors the cashflow list card styling.
 */
export function RecurringCashflowCard({
  recurring: rec,
  tags,
  onEdit,
  onDelete,
}: RecurringCashflowCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const isInflow = rec.type === 'DEPOSIT' || rec.type === 'PROFIT';
  const signed = isInflow ? rec.amount : rec.amount.negated();

  const frequencyText = () => {
    const freq = rec.frequency.toLowerCase();
    const unitMap: Record<string, string> = {
      daily: t('recurring.daily'),
      weekly: t('recurring.weekly'),
      monthly: t('recurring.monthly'),
      yearly: t('recurring.yearly'),
    };
    if (rec.interval === 1) return unitMap[freq] ?? freq;
    return `${t('recurring.repeatEvery')} ${rec.interval} ${(
      unitMap[freq] ?? freq
    ).toLowerCase()}`;
  };

  const endText = () => {
    if (rec.endType === 'NEVER') return t('recurring.neverEnds');
    if (rec.endType === 'AFTER_COUNT') {
      if (rec.remainingCount != null) {
        return t('recurring.endsAfterCountWithRemaining', {
          total: rec.endCount,
          remaining: rec.remainingCount,
        });
      }
      return t('recurring.endsAfterCount', { count: rec.endCount });
    }
    if (rec.endType === 'ON_DATE' && rec.endDate) {
      return t('recurring.endsOnDate', { date: formatDate(rec.endDate, tz) });
    }
    return '';
  };

  return (
    <Card flush className="flex flex-col gap-3 px-[15px] py-3.5">
      {/* Type chip + inactive marker, with the lead signed amount */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CashflowTypeChip type={rec.type} />
          {!rec.isActive && (
            <span className="inline-flex items-center rounded-full bg-surface-sunken px-2 py-px text-[11px] font-semibold text-fg-muted">
              {t('recurring.inactive')}
            </span>
          )}
        </div>
        <span
          className={cn(
            'shrink-0 text-[16px] font-bold leading-tight tracking-[-0.01em] tabular-nums',
            isInflow ? 'fg-price-up' : 'fg-price-down',
          )}
        >
          {formatCurrency(signed, rec.currency, { showPositiveSign: true })}
        </span>
      </div>

      {/* Schedule: frequency · start · end */}
      <div className="flex flex-col gap-1 text-[13px] text-fg-muted">
        <span className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" />
          {frequencyText()}
        </span>
        <span>
          {t('recurring.startsOn', { date: formatDate(rec.startDate, tz) })}
        </span>
        <span>{endText()}</span>
      </div>

      {rec.tags.length > 0 && (
        <TagDisplay tags={tags} selectedTagIds={rec.tags} maxVisible={6} />
      )}

      {rec.remarks && (
        <p className="text-xs italic leading-snug text-fg-muted">
          {rec.remarks}
        </p>
      )}

      {/* Actions row */}
      <div className="flex items-center justify-end gap-1.5 border-t border-border pt-[11px]">
        <button
          type="button"
          className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-primary/10 hover:text-primary active:bg-primary/15"
          onClick={onEdit}
          title={t('common.edit')}
          aria-label={t('common.edit')}
        >
          <Pencil className="h-[15px] w-[15px]" />
        </button>
        <button
          type="button"
          className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full text-fg-muted transition-colors hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15"
          onClick={onDelete}
          title={t('common.delete')}
          aria-label={t('common.delete')}
        >
          <Trash2 className="h-[15px] w-[15px]" />
        </button>
      </div>
    </Card>
  );
}
