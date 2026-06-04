import { useTranslation } from 'react-i18next';
import {
  Clock,
  Flag,
  Infinity as InfinityIcon,
  Pencil,
  Trash2,
} from 'lucide-react';
import { RecurringCashflow, Tag } from '../../types';
import { Pill } from '../ds';
import { TagDisplay } from '../TagDisplay';
import { CashflowTypeChip } from './CashflowTypeChip';
import { frequencyLabel, endConditionDisplay } from './recurringDisplay';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';

interface RecurringCashflowTableProps {
  recurring: RecurringCashflow[];
  tags: Tag[];
  onEdit: (rec: RecurringCashflow) => void;
  onDelete: (id: string) => void;
}

/**
 * Desktop ledger table for recurring-cashflow templates — the bounded-list
 * (≤100/portfolio, so no sort / page / select) counterpart to the redesigned
 * one-off `CashflowTable`. Reuses the shared `ds-table` chrome and the same
 * always-visible `ds-row-action` icons + Actions header (NOT the design's
 * hover-reveal actions — the one-off table is the reference per the brief).
 *
 * Columns: Status · Type · Remark(+tags) · Schedule · Starts · Ends · Amount · Actions.
 */
export function RecurringCashflowTable({
  recurring,
  tags,
  onEdit,
  onDelete,
}: RecurringCashflowTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  // Natural-language schedule sub-line ("every month" / "every 3 months").
  const scheduleSub = (rec: RecurringCashflow) => {
    const single = rec.interval === 1;
    const map: Record<RecurringCashflow['frequency'], [string, string]> = {
      DAILY: ['recurring.everyDay', 'recurring.everyDays'],
      WEEKLY: ['recurring.everyWeek', 'recurring.everyWeeks'],
      MONTHLY: ['recurring.everyMonth', 'recurring.everyMonths'],
      YEARLY: ['recurring.everyYear', 'recurring.everyYears'],
    };
    const [oneKey, manyKey] = map[rec.frequency];
    return single ? t(oneKey) : t(manyKey, { count: rec.interval });
  };

  // Amount cadence sub ("/ month"). When interval > 1 the amount is per
  // OCCURRENCE = per N units, so we say "/ 3 months" (NOT "/ month") to stay
  // honest about what the figure represents.
  const cadence = (rec: RecurringCashflow) => {
    const single = rec.interval === 1;
    const map: Record<RecurringCashflow['frequency'], [string, string]> = {
      DAILY: ['recurring.perDay', 'recurring.perDays'],
      WEEKLY: ['recurring.perWeek', 'recurring.perWeeks'],
      MONTHLY: ['recurring.perMonth', 'recurring.perMonths'],
      YEARLY: ['recurring.perYear', 'recurring.perYears'],
    };
    const [oneKey, manyKey] = map[rec.frequency];
    return single ? t(oneKey) : t(manyKey, { count: rec.interval });
  };

  // End condition → pill (shared decision; pill chrome local). NEVER = neutral
  // "Never ends"; dated / count = amber (warning) with a short label.
  const endPill = (rec: RecurringCashflow) => {
    const end = endConditionDisplay(rec, t, tz);
    const Icon = end.kind === 'never' ? InfinityIcon : Flag;
    return (
      <Pill
        variant={end.kind === 'never' ? 'neutral' : 'warning'}
        title={end.title}
      >
        <Icon className="h-3 w-3" />
        {end.label}
      </Pill>
    );
  };

  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th style={{ width: 104 }}>{t('common.status')}</th>
          <th style={{ width: 120 }}>{t('common.type')}</th>
          <th>{t('common.remarks')}</th>
          <th style={{ width: 168 }}>{t('recurring.schedule')}</th>
          <th style={{ width: 124 }}>{t('recurring.startsLabel')}</th>
          <th style={{ width: 168 }}>{t('recurring.endsLabel')}</th>
          <th className="text-right" style={{ width: 160 }}>
            {t('common.amount')}
          </th>
          <th className="text-right" style={{ width: 92 }}>
            {t('common.actions')}
          </th>
        </tr>
      </thead>
      <tbody>
        {recurring.map((rec) => {
          const isInflow = rec.type === 'DEPOSIT' || rec.type === 'PROFIT';
          // Magnitude is stored unsigned; outflows render negated so
          // formatCurrency shows the sign. Tone follows the direction.
          const signed = isInflow ? rec.amount : rec.amount.negated();
          const hasTags = rec.tags.length > 0;

          return (
            <tr key={rec.id}>
              <td>
                {rec.isActive ? (
                  <Pill variant="success">{t('recurring.active')}</Pill>
                ) : (
                  <Pill variant="neutral">{t('recurring.inactive')}</Pill>
                )}
              </td>

              <td>
                <CashflowTypeChip type={rec.type} />
              </td>

              {/* Remark (NOT bold) with tags stacked underneath — mirrors the
                  position row's name+tags pattern. */}
              <td>
                {rec.remarks || hasTags ? (
                  <div className="flex flex-col gap-1.5">
                    {rec.remarks ? (
                      <span
                        className="block max-w-[320px] truncate text-[12.5px] leading-tight text-fg"
                        title={rec.remarks}
                      >
                        {rec.remarks}
                      </span>
                    ) : null}
                    {hasTags && (
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={rec.tags}
                        maxVisible={4}
                      />
                    )}
                  </div>
                ) : (
                  <span className="text-[12.5px] italic text-fg-muted">
                    {t('common.noRemark')}
                  </span>
                )}
              </td>

              {/* Schedule: clock + frequency main + natural-language sub. */}
              <td>
                <div className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                  <div className="flex flex-col leading-tight">
                    <span className="text-[12.5px] font-medium text-fg">
                      {frequencyLabel(rec, t)}
                    </span>
                    <span className="text-[11px] text-fg-muted">
                      {scheduleSub(rec)}
                    </span>
                  </div>
                </div>
              </td>

              <td className="tabular-nums text-fg-muted">
                {formatDate(rec.startDate, tz)}
              </td>

              <td>{endPill(rec)}</td>

              {/* Amount in own currency (convention 10), signed + toned, with
                  the cadence sub beneath. A genuine 0 still renders as "0". */}
              <td className="text-right">
                <div className="flex flex-col items-end gap-px leading-tight">
                  <span
                    className={cn(
                      'font-semibold tabular-nums',
                      isInflow ? 'fg-price-up' : 'fg-price-down',
                    )}
                  >
                    {formatCurrency(signed, rec.currency, {
                      showPositiveSign: true,
                    })}
                  </span>
                  <span className="text-[11px] font-medium text-fg-muted">
                    {cadence(rec)}
                  </span>
                </div>
              </td>

              <td onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    className="ds-row-action"
                    onClick={() => onEdit(rec)}
                    title={t('common.edit')}
                    aria-label={t('common.edit')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="ds-row-action ds-row-action--danger"
                    onClick={() => onDelete(rec.id)}
                    title={t('common.delete')}
                    aria-label={t('common.delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
