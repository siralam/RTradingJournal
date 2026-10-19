import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Calendar,
  Clock,
  Flag,
  Infinity as InfinityIcon,
  Pencil,
  Trash2,
} from 'lucide-react';
import { RecurringFXConversion, Tag } from '../../types';
import { Card, Pill } from '../ds';
import { TagDisplay } from '../TagDisplay';
import {
  frequencyLabel,
  endConditionDisplay,
} from '../../utils/recurringDisplay';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface RecurringFXConversionCardProps {
  recurring: RecurringFXConversion;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for one recurring-FX-conversion template — the stacked equivalent
 * of a desktop `RecurringFXConversionTable` row, and the FX twin of
 * `RecurringCashflowCard`. Row 1: the from→to conversion (+ inactive badge,
 * since there is no Status column on mobile). Row 2: the remark (wraps before
 * the always-visible edit/delete actions). Tags + an optional cost line follow;
 * a 3-cell stat strip (Frequency · Starts · Ends) anchors the foot.
 */
export const RecurringFXConversionCard = memo(
  function RecurringFXConversionCard({
    recurring: rec,
    tags,
    onEdit,
    onDelete,
  }: RecurringFXConversionCardProps) {
    const { t } = useTranslation();
    const tz = useUserTimezone() ?? 'UTC';
    const { mask } = useMasking();

    const hasTags = rec.tags.length > 0;
    const hasCost = rec.transactionCost.gt(0);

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
          {/* Row 1: source amount → target CURRENCY (the target amount is
              computed from the latest rate at generation time) + inactive badge. */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="fg-price-down text-[15px] font-bold leading-tight tabular-nums">
                {mask(
                  formatCurrency(rec.fromAmount.negated(), rec.fromCurrency, {
                    showPositiveSign: true,
                  }),
                )}
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
              <span className="text-[15px] font-bold uppercase leading-tight tracking-wide text-fg-subtle">
                {rec.toCurrency}
              </span>
              {!rec.isActive && (
                <Pill variant="neutral">{t('recurring.inactive')}</Pill>
              )}
            </div>
          </div>

          <p className="mt-1.5 text-[12px] font-medium text-fg-muted">
            {t('fxConversions.atMarketRate')}
          </p>

          {hasCost && (
            <p className="mt-2 text-[13px] text-fg-subtle">
              {t('fxConversions.costLabel', {
                amount: mask(
                  formatCurrency(
                    rec.transactionCost,
                    rec.transactionCostCurrency,
                  ),
                ),
              })}
            </p>
          )}

          {/* Row 2: remark (NOT bold; wraps before the actions) + edit/delete. */}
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
              <TagDisplay
                tags={tags}
                selectedTagIds={rec.tags}
                maxVisible={6}
              />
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
  },
);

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
