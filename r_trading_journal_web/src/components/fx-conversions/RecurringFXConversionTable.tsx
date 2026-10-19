import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Clock,
  Flag,
  Infinity as InfinityIcon,
  Pencil,
  Trash2,
} from 'lucide-react';
import { RecurringFXConversion, Tag } from '../../types';
import { Pill } from '../ds';
import { TagDisplay } from '../TagDisplay';
import {
  frequencyLabel,
  scheduleSubLabel,
  endConditionDisplay,
} from '../../utils/recurringDisplay';
import { formatCurrency } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface RecurringFXConversionTableProps {
  recurring: RecurringFXConversion[];
  tags: Tag[];
  onEdit: (rec: RecurringFXConversion) => void;
  onDelete: (id: string) => void;
}

/**
 * Desktop ledger table for recurring-FX-conversion templates — the bounded-list
 * (≤100/portfolio, so no sort / page / select) counterpart to the redesigned
 * one-off `FXConversionTable`, and the FX twin of `RecurringCashflowTable`.
 * Reuses the shared `ds-table` chrome, the shared `recurringDisplay` SSOT for
 * the schedule + end-condition labels, and always-visible `ds-row-action` icons.
 *
 * Columns: Status · Schedule · Starts · Ends · Conversion(from→to + cost) ·
 * Remark(+tags) · Actions. There is no Type column (FX conversions have no type).
 */
export function RecurringFXConversionTable({
  recurring,
  tags,
  onEdit,
  onDelete,
}: RecurringFXConversionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  // End condition → pill (shared decision; pill chrome local). NEVER = neutral
  // "Never ends"; dated / count = amber (warning) with a short label.
  const endPill = (rec: RecurringFXConversion) => {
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
          <th style={{ width: 168 }}>{t('recurring.schedule')}</th>
          <th style={{ width: 124 }}>{t('recurring.startsLabel')}</th>
          <th style={{ width: 168 }}>{t('recurring.endsLabel')}</th>
          <th className="text-right" style={{ width: 240 }}>
            {t('fxConversions.conversion')}
          </th>
          <th>{t('common.remarks')}</th>
          <th className="text-right" style={{ width: 92 }}>
            {t('common.actions')}
          </th>
        </tr>
      </thead>
      <tbody>
        {recurring.map((rec) => {
          const hasTags = rec.tags.length > 0;
          const hasCost = rec.transactionCost.gt(0);

          return (
            <tr key={rec.id}>
              <td>
                {rec.isActive ? (
                  <Pill variant="success">{t('recurring.active')}</Pill>
                ) : (
                  <Pill variant="neutral">{t('recurring.inactive')}</Pill>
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
                      {scheduleSubLabel(rec, t)}
                    </span>
                  </div>
                </div>
              </td>

              <td className="tabular-nums text-fg-muted">
                {formatDate(rec.startDate, tz)}
              </td>

              <td>{endPill(rec)}</td>

              {/* Conversion: source amount (own currency, toned down) → target
                  CURRENCY only — the target amount is computed from the latest
                  rate at generation time, so a template has no fixed to-amount.
                  An "at market rate" hint + the cost (if any) sit beneath. */}
              <td className="text-right">
                <div className="flex flex-col items-end gap-px leading-tight">
                  <span className="flex items-center justify-end gap-1.5">
                    <span className="fg-price-down font-semibold tabular-nums">
                      {mask(
                        formatCurrency(
                          rec.fromAmount.negated(),
                          rec.fromCurrency,
                          {
                            showPositiveSign: true,
                          },
                        ),
                      )}
                    </span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-fg-muted" />
                    <span className="text-[12.5px] font-bold uppercase tracking-wide text-fg-subtle">
                      {rec.toCurrency}
                    </span>
                  </span>
                  <span className="text-[11px] font-medium text-fg-muted">
                    {t('fxConversions.atMarketRate')}
                  </span>
                  {hasCost && (
                    <span className="text-[11px] font-medium text-fg-muted">
                      {t('fxConversions.costLabel', {
                        amount: mask(
                          formatCurrency(
                            rec.transactionCost,
                            rec.transactionCostCurrency,
                          ),
                        ),
                      })}
                    </span>
                  )}
                </div>
              </td>

              {/* Remark (NOT bold) with tags stacked underneath. */}
              <td>
                {rec.remarks || hasTags ? (
                  <div className="flex flex-col gap-1.5">
                    {rec.remarks ? (
                      <span
                        className="block max-w-[280px] truncate text-[12.5px] leading-tight text-fg"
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
