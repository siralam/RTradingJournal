import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Repeat, Trash2 } from 'lucide-react';
import { Cashflow, Tag } from '../types';
import { Card } from './ds';
import { CashflowTypeChip } from './cashflows/CashflowTypeChip';
import { TagDisplay } from './TagDisplay';
import { cn } from './ds-primitives/utils';
import { formatCurrency } from '../utils/decimal';
import { formatDate, formatTime } from '../utils/datetime';
import { useUserTimezone } from '../hooks';
import { useMasking } from '../masking-context';

interface CashflowCardProps {
  cashflow: Cashflow;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for one cashflow — the stacked equivalent of a desktop
 * `CashflowTable` row. Type chip + recurring marker lead; the signed amount (in
 * the cashflow's OWN currency, toned up/down by direction) anchors the right;
 * tags + remarks follow, with date·time and the edit / delete actions at the
 * bottom. Mirrors `TransactionCard`.
 */
export const CashflowCard = memo(function CashflowCard({
  cashflow,
  tags,
  onEdit,
  onDelete,
}: CashflowCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const isInflow = cashflow.type === 'DEPOSIT' || cashflow.type === 'PROFIT';
  const signed = isInflow ? cashflow.amount : cashflow.amount.negated();
  const hasTags = cashflow.tags.length > 0;

  return (
    <Card flush className="flex flex-col gap-3 px-[15px] py-3.5">
      {/* Type + recurring marker, with the lead signed amount */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CashflowTypeChip type={cashflow.type} />
          {cashflow.recurringCashflowId && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted">
              <Repeat className="h-3 w-3" />
              {t('common.recurring')}
            </span>
          )}
        </div>
        <span
          className={cn(
            'shrink-0 text-[16px] font-bold leading-tight tracking-[-0.01em] tabular-nums',
            isInflow ? 'fg-price-up' : 'fg-price-down',
          )}
        >
          {mask(
            formatCurrency(signed, cashflow.currency, {
              showPositiveSign: true,
            }),
          )}
        </span>
      </div>

      {hasTags && (
        <TagDisplay tags={tags} selectedTagIds={cashflow.tags} maxVisible={6} />
      )}

      {cashflow.remarks && (
        <p className="text-[14px] leading-snug text-fg">{cashflow.remarks}</p>
      )}

      {/* date·time, and the always-visible edit / delete actions */}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-[11px]">
        <span className="text-[11.5px] tabular-nums text-fg-muted">
          {formatDate(cashflow.date, tz)} · {formatTime(cashflow.date, tz)}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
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
      </div>
    </Card>
  );
});
