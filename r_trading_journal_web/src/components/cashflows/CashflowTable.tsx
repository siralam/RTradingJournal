import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Pencil, Repeat, Trash2 } from 'lucide-react';
import { Cashflow, Tag } from '../../types';
import { Checkbox } from '../ds-primitives/checkbox';
import { TagDisplay } from '../TagDisplay';
import { CashflowTypeChip } from './CashflowTypeChip';
import { cn } from '../ds-primitives/utils';
import { formatCurrency } from '../../utils/decimal';
import { formatDate, formatTime } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface CashflowTableProps {
  cashflows: Cashflow[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (cashflow: Cashflow) => void;
  onDelete: (id: string) => void;
  /** `date` is the only server-sortable column; the header toggles direction. */
  sortDir: 'asc' | 'desc';
  onSortToggle: () => void;
}

export function CashflowTable({
  cashflows,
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
}: CashflowTableProps) {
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
              {t('cashflows.dateTime')}
              {sortDir === 'asc' ? (
                <ArrowUp className="h-3 w-3 text-primary" />
              ) : (
                <ArrowDown className="h-3 w-3 text-primary" />
              )}
            </button>
          </th>
          <th style={{ width: 120 }}>{t('common.type')}</th>
          <th>{t('common.remarks')}</th>
          <th className="text-right" style={{ width: 160 }}>
            {t('common.amount')}
          </th>
          <th className="text-right" style={{ width: 92 }}>
            {t('common.actions')}
          </th>
        </tr>
      </thead>
      <tbody>
        {cashflows.map((cashflow) => {
          const isSelected = selectedIds.has(cashflow.id);
          const isInflow =
            cashflow.type === 'DEPOSIT' || cashflow.type === 'PROFIT';
          // Magnitude is stored unsigned; outflows render as a negated figure so
          // formatCurrency shows the sign (+ for inflow, - for outflow; a genuine
          // 0 stays unsigned). Tone follows the sign.
          const signed = isInflow ? cashflow.amount : cashflow.amount.negated();
          const hasTags = cashflow.tags.length > 0;

          return (
            <tr
              key={cashflow.id}
              className={cn(isSelected && 'bg-primary/[0.05]')}
            >
              <td onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    onToggleSelect(cashflow.id, !!checked)
                  }
                />
              </td>

              <td>
                <div className="flex flex-col gap-px leading-tight">
                  <span className="text-[12.5px] font-medium tabular-nums text-fg">
                    {formatDate(cashflow.date, tz)}
                  </span>
                  <span className="text-[11px] tabular-nums text-fg-muted">
                    {formatTime(cashflow.date, tz)}
                  </span>
                </div>
              </td>

              <td>
                <div className="flex flex-col items-start gap-1.5">
                  <CashflowTypeChip type={cashflow.type} />
                  {cashflow.recurringCashflowId && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-fg-muted">
                      <Repeat className="h-3 w-3" />
                      {t('common.recurring')}
                    </span>
                  )}
                </div>
              </td>

              <td>
                {hasTags || cashflow.remarks ? (
                  <div className="flex flex-col gap-1.5">
                    {hasTags && (
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={cashflow.tags}
                        maxVisible={4}
                      />
                    )}
                    {cashflow.remarks && (
                      <span
                        className="block max-w-[320px] truncate text-[12.5px] leading-tight text-fg"
                        title={cashflow.remarks}
                      >
                        {cashflow.remarks}
                      </span>
                    )}
                  </div>
                ) : (
                  dash
                )}
              </td>

              {/* Amount in the cashflow's OWN currency (convention 10), signed by
                  direction and toned up/down. A genuine 0 still renders as "0". */}
              <td
                className={cn(
                  'text-right font-semibold tabular-nums',
                  isInflow ? 'fg-price-up' : 'fg-price-down',
                )}
              >
                {mask(
                  formatCurrency(signed, cashflow.currency, {
                    showPositiveSign: true,
                  }),
                )}
              </td>

              <td onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    className="ds-row-action"
                    onClick={() => onEdit(cashflow)}
                    title={t('common.edit')}
                    aria-label={t('common.edit')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="ds-row-action ds-row-action--danger"
                    onClick={() => onDelete(cashflow.id)}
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
