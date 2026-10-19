import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Pencil, Repeat, Trash2 } from 'lucide-react';
import { FXConversion, Tag } from '../../types';
import { Card } from '../ds';
import { TagDisplay } from '../TagDisplay';
import { formatCurrency } from '../../utils/decimal';
import { formatDate, formatTime } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface FXConversionCardProps {
  fxConversion: FXConversion;
  tags: Tag[];
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for one FX conversion — the stacked equivalent of a desktop
 * `FXConversionTable` row. The from→to legs lead (from toned down, to toned up,
 * each in its own currency per convention 10); the recurring marker, tags, cost
 * and remark follow, with date·time and the always-visible edit / delete actions
 * at the bottom. Mirrors `CashflowCard`.
 */
export const FXConversionCard = memo(function FXConversionCard({
  fxConversion: fx,
  tags,
  onEdit,
  onDelete,
}: FXConversionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const hasTags = fx.tags.length > 0;
  const hasCost = fx.transactionCost.gt(0);

  return (
    <Card flush className="flex flex-col gap-3 px-[15px] py-3.5">
      {/* Conversion legs + recurring marker */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="fg-price-down text-[15px] font-bold leading-tight tracking-[-0.01em] tabular-nums">
            {mask(
              formatCurrency(fx.fromAmount.negated(), fx.fromCurrency, {
                showPositiveSign: true,
              }),
            )}
          </span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
          <span className="fg-price-up text-[15px] font-bold leading-tight tracking-[-0.01em] tabular-nums">
            {mask(
              formatCurrency(fx.toAmount, fx.toCurrency, {
                showPositiveSign: true,
              }),
            )}
          </span>
        </div>
        {fx.recurringFXConversionId && (
          <span className="inline-flex w-fit items-center gap-1 text-[11px] font-medium text-fg-muted">
            <Repeat className="h-3 w-3" />
            {t('common.recurring')}
          </span>
        )}
      </div>

      {hasTags && (
        <TagDisplay tags={tags} selectedTagIds={fx.tags} maxVisible={6} />
      )}

      {hasCost && (
        <p className="text-[13px] text-fg-subtle">
          {t('fxConversions.costLabel', {
            amount: mask(
              formatCurrency(fx.transactionCost, fx.transactionCostCurrency),
            ),
          })}
        </p>
      )}

      {fx.remarks && (
        <p className="text-[14px] leading-snug text-fg">{fx.remarks}</p>
      )}

      {/* date·time, and the always-visible edit / delete actions */}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-[11px]">
        <span className="text-[11.5px] tabular-nums text-fg-muted">
          {formatDate(fx.date, tz)} · {formatTime(fx.date, tz)}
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
