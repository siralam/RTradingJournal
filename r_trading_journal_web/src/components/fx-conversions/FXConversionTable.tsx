import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Pencil,
  Repeat,
  Trash2,
} from 'lucide-react';
import { FXConversion, Tag } from '../../types';
import { Checkbox } from '../ds-primitives/checkbox';
import { TagDisplay } from '../TagDisplay';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate, formatTime } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface FXConversionTableProps {
  fxConversions: FXConversion[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (fxConversion: FXConversion) => void;
  onDelete: (id: string) => void;
  /** `date` is the only server-sortable column; the header toggles direction. */
  sortDir: 'asc' | 'desc';
  onSortToggle: () => void;
}

export function FXConversionTable({
  fxConversions,
  tags,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onEdit,
  onDelete,
  sortDir,
  onSortToggle,
}: FXConversionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const dash = <span className="text-fg-muted">—</span>;

  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th style={{ width: 38 }}>
            <Checkbox
              checked={
                selectAllIndeterminate ? 'indeterminate' : selectAllChecked
              }
              onCheckedChange={(checked) => onSelectAllChange(!!checked)}
            />
          </th>
          <th
            style={{ width: 116 }}
            aria-sort={sortDir === 'asc' ? 'ascending' : 'descending'}
          >
            <button
              type="button"
              onClick={onSortToggle}
              data-active="true"
              className="ds-th-sort"
            >
              {t('common.dateTime')}
              {sortDir === 'asc' ? (
                <ArrowUp className="h-3 w-3 text-primary" />
              ) : (
                <ArrowDown className="h-3 w-3 text-primary" />
              )}
            </button>
          </th>
          <th className="text-right" style={{ width: 150 }}>
            {t('common.from')}
          </th>
          <th style={{ width: 36 }} aria-hidden="true"></th>
          {/* To is LEFT-aligned (From right + To left → both hug the arrow, so
              the conversion reads naturally "100 USD → 780 HKD"). */}
          <th style={{ width: 150 }}>{t('common.to')}</th>
          <th className="pl-8 text-right" style={{ width: 148 }}>
            {t('common.transactionCost')}
          </th>
          <th>{t('common.remarks')}</th>
          <th className="text-right" style={{ width: 92 }}>
            {t('common.actions')}
          </th>
        </tr>
      </thead>
      <tbody>
        {fxConversions.map((fx) => {
          const isSelected = selectedIds.has(fx.id);
          const hasTags = fx.tags.length > 0;
          const hasCost = fx.transactionCost.gt(0);

          return (
            <tr key={fx.id} className={cn(isSelected && 'bg-primary/[0.05]')}>
              <td onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    onToggleSelect(fx.id, !!checked)
                  }
                />
              </td>

              <td>
                <div className="flex flex-col gap-px leading-tight">
                  <span className="text-[12.5px] font-medium tabular-nums text-fg">
                    {formatDate(fx.date, tz)}
                  </span>
                  <span className="text-[11px] tabular-nums text-fg-muted">
                    {formatTime(fx.date, tz)}
                  </span>
                  {fx.recurringFXConversionId && (
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted">
                      <Repeat className="h-3 w-3" />
                      {t('common.recurring')}
                    </span>
                  )}
                </div>
              </td>

              {/* From (outflow leg) — toned down, in its own currency. */}
              <td className="fg-price-down text-right font-semibold tabular-nums">
                {mask(
                  formatCurrency(fx.fromAmount.negated(), fx.fromCurrency, {
                    showPositiveSign: true,
                  }),
                )}
              </td>

              <td className="text-center">
                <ArrowRight className="mx-auto h-4 w-4 text-fg-muted" />
              </td>

              {/* To (inflow leg) — toned up, in its own currency. Left-aligned
                  so it sits next to the arrow (see the header note). */}
              <td className="fg-price-up font-semibold tabular-nums">
                {mask(
                  formatCurrency(fx.toAmount, fx.toCurrency, {
                    showPositiveSign: true,
                  }),
                )}
              </td>

              {/* Cost is a fee magnitude (the column header gives context), so
                  it renders unsigned + muted — consistent with the "Cost: X"
                  the cards and the recurring surfaces show. pl-8 sets it apart
                  from the now left-aligned To column. */}
              <td className="pl-8 text-right tabular-nums text-fg-subtle">
                {hasCost
                  ? mask(
                      formatCurrency(
                        fx.transactionCost,
                        fx.transactionCostCurrency,
                      ),
                    )
                  : dash}
              </td>

              <td>
                {hasTags || fx.remarks ? (
                  <div className="flex flex-col gap-1.5">
                    {hasTags && (
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={fx.tags}
                        maxVisible={4}
                      />
                    )}
                    {fx.remarks && (
                      <span
                        className="block max-w-[280px] truncate text-[12.5px] leading-tight text-fg"
                        title={fx.remarks}
                      >
                        {fx.remarks}
                      </span>
                    )}
                  </div>
                ) : (
                  dash
                )}
              </td>

              <td onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    className="ds-row-action"
                    onClick={() => onEdit(fx)}
                    title={t('common.edit')}
                    aria-label={t('common.edit')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="ds-row-action ds-row-action--danger"
                    onClick={() => onDelete(fx.id)}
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
