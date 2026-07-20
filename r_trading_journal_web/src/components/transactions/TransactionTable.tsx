import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Pencil, Trash2 } from 'lucide-react';
import { Transaction, Tag } from '../../types';
import { Pill } from '../ds';
import { Checkbox } from '../ds-primitives/checkbox';
import { TagDisplay } from '../TagDisplay';
import { TransactionTypeChip } from './TransactionTypeChip';
import { cn } from '../ds-primitives/utils';
import {
  formatNumberClean,
  formatPriceCompact,
} from '../../utils/calculations';
import { formatCurrency, ZERO } from '../../utils/decimal';
import { formatDate, formatTime } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';

interface TransactionTableProps {
  transactions: Transaction[];
  tags: Tag[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onEdit: (transaction: Transaction) => void;
  onDelete: (id: string) => void;
  /** `date` is the only server-sortable column; the header toggles direction. */
  sortDir: 'asc' | 'desc';
  onSortToggle: () => void;
}

export function TransactionTable({
  transactions,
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
}: TransactionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  // Entity-level amounts stay in the position's own currency (convention 10).
  // Fall back to a plain number when the currency is somehow unknown rather
  // than mislabelling it. Masked here so every caller gets the privacy toggle
  // for free.
  const money = (
    value: Parameters<typeof formatNumberClean>[0],
    ccy: string | null,
  ) => mask(ccy ? formatCurrency(value, ccy) : formatNumberClean(value));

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
              {t('transactions.dateTime')}
              {sortDir === 'asc' ? (
                <ArrowUp className="h-3 w-3 text-primary" />
              ) : (
                <ArrowDown className="h-3 w-3 text-primary" />
              )}
            </button>
          </th>
          <th style={{ width: 84 }}>{t('common.type')}</th>
          <th>{t('transactions.position')}</th>
          <th className="text-right" style={{ width: 96 }}>
            {t('common.quantity')}
          </th>
          <th className="text-right" style={{ width: 108 }}>
            {t('transactions.price')}
          </th>
          <th className="text-right" style={{ width: 140 }}>
            {t('transactions.value')}
          </th>
          <th className="text-right" style={{ width: 100 }}>
            {t('common.fees')}
          </th>
          <th className="text-right" style={{ width: 92 }}>
            {t('common.actions')}
          </th>
        </tr>
      </thead>
      <tbody>
        {transactions.map((txn) => {
          const isSelected = selectedIds.has(txn.id);
          const value =
            txn.type === 'BUY' || txn.type === 'SELL'
              ? (txn.quantity ?? ZERO).times(txn.price ?? ZERO)
              : txn.amount;

          return (
            <tr key={txn.id} className={cn(isSelected && 'bg-primary/[0.05]')}>
              <td onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    onToggleSelect(txn.id, !!checked)
                  }
                />
              </td>

              <td>
                <div className="flex flex-col gap-px leading-tight">
                  <span className="text-[12.5px] font-medium tabular-nums text-fg">
                    {formatDate(txn.date, tz)}
                  </span>
                  <span className="text-[11px] tabular-nums text-fg-muted">
                    {formatTime(txn.date, tz)}
                  </span>
                </div>
              </td>

              <td>
                <TransactionTypeChip type={txn.type} />
              </td>

              <td>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-bold tracking-[0.01em] tabular-nums">
                      {txn.ticker}
                    </span>
                    <Pill variant="asset">{txn.assetType}</Pill>
                    {txn.currency && (
                      <Pill variant="currency">{txn.currency}</Pill>
                    )}
                  </div>
                  {txn.assetName && (
                    <span
                      className="block max-w-[240px] truncate text-xs leading-tight text-fg-muted"
                      title={txn.assetName}
                    >
                      {txn.assetName}
                    </span>
                  )}
                  {txn.tags.length > 0 && (
                    <TagDisplay
                      tags={tags}
                      selectedTagIds={txn.tags}
                      maxVisible={4}
                    />
                  )}
                  {txn.remarks && (
                    <span
                      className="block max-w-[260px] truncate text-[11.5px] leading-tight text-fg-muted"
                      title={txn.remarks}
                    >
                      {txn.remarks}
                    </span>
                  )}
                </div>
              </td>

              {/* Quantity + per-unit price are not meaningful for a dividend
                  (a cash event), so show "—" rather than 0. Otherwise "—" means
                  the field is genuinely absent. Price uses formatPriceCompact
                  (sig-figs, like the closed-positions table) — NOT
                  formatCurrency, which would clamp crypto micro-prices to 2dp. */}
              <td className="text-right tabular-nums">
                {txn.type === 'DIVIDEND' || txn.quantity == null
                  ? dash
                  : mask(formatNumberClean(txn.quantity))}
              </td>

              <td className="text-right tabular-nums">
                {txn.type === 'DIVIDEND' || txn.price == null
                  ? dash
                  : mask(formatPriceCompact(txn.price))}
              </td>

              {/* value + fee are money totals → own-currency symbol, and a
                  genuine 0 renders as "0" (convention 14 / sibling precedent),
                  never an em-dash. */}
              <td className="text-right font-medium tabular-nums">
                {money(value, txn.currency)}
              </td>

              <td className="text-right tabular-nums text-fg-muted">
                {money(txn.fees, txn.currency)}
              </td>

              <td onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    className="ds-row-action"
                    onClick={() => onEdit(txn)}
                    title={t('common.edit')}
                    aria-label={t('common.edit')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="ds-row-action ds-row-action--danger"
                    onClick={() => onDelete(txn.id)}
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
