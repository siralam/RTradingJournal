import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowDownUp, ArrowUp, ArrowUpDown } from 'lucide-react';
import { ClosedPosition, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { Checkbox } from '../ds-primitives/checkbox';
import { Pill } from '../ds';
import {
  closedReturnPercentFraction,
  closedReturnR,
  formatCurrency,
  formatPercent,
  formatPriceCompact,
  formatReturnR,
  holdingDays,
  toBaseCurrency,
} from '../../utils/calculations';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';
import { TagDisplay } from '../TagDisplay';
import { cn } from '../ds-primitives/utils';

// Only server-backed columns are sortable: entry/exit dates + Realised P&L.
// Days, Return %, and Return (R) are derived/computed, so their headers are
// static (sorting by them would require loading the full set).
export type ClosedPositionSortBy =
  | 'entryDate'
  | 'lastTransactionDate'
  | 'realisedPnl';
export type ClosedPositionSortDir = 'asc' | 'desc';
/** null = no explicit sort. */
export type ClosedPositionSortByOrNull = ClosedPositionSortBy | null;

interface ClosedPositionTableProps {
  positions: ClosedPosition[];
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  /** Portfolio 1R size (base currency) for Return (R). Null → Return (R) "--". */
  rValue: Decimal | null;
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onView: (position: ClosedPosition) => void;
  onAddTransaction: (positionId: string) => void;
  sortBy: ClosedPositionSortByOrNull;
  sortDir: ClosedPositionSortDir;
  onSortChange: (sortBy: ClosedPositionSortBy) => void;
}

export function ClosedPositionTable({
  positions,
  tags,
  baseCurrency,
  fxRates,
  rValue,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onView,
  onAddTransaction,
  sortBy,
  sortDir,
  onSortChange,
}: ClosedPositionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  // WAI-ARIA sort state for a sortable <th>: the active column announces its
  // direction, the rest stay "none" (sortable, not sorted).
  const ariaSort = (column: ClosedPositionSortBy) =>
    sortBy === column
      ? sortDir === 'asc'
        ? ('ascending' as const)
        : ('descending' as const)
      : ('none' as const);

  const sortArrow = (column: ClosedPositionSortBy) => {
    if (column !== sortBy) {
      return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-primary" />
    ) : (
      <ArrowDown className="h-3 w-3 text-primary" />
    );
  };

  const sortableHeader = (
    column: ClosedPositionSortBy,
    label: string,
    align: 'left' | 'right' = 'left',
  ) => (
    <button
      type="button"
      onClick={() => onSortChange(column)}
      data-active={sortBy === column ? 'true' : 'false'}
      className={cn('ds-th-sort', align === 'right' && 'ds-th-sort--right')}
    >
      {label}
      {sortArrow(column)}
    </button>
  );

  return (
    <table className="ds-table">
      <thead>
        <tr>
          <th style={{ width: 36 }}>
            <Checkbox
              checked={
                selectAllIndeterminate ? 'indeterminate' : selectAllChecked
              }
              onCheckedChange={(checked) => onSelectAllChange(!!checked)}
            />
          </th>
          <th>{t('positions.position')}</th>
          <th style={{ width: 124 }} aria-sort={ariaSort('entryDate')}>
            {sortableHeader('entryDate', t('positions.entry'))}
          </th>
          <th
            style={{ width: 124 }}
            aria-sort={ariaSort('lastTransactionDate')}
          >
            {sortableHeader('lastTransactionDate', t('positions.exit'))}
          </th>
          <th style={{ width: 76 }}>{t('positions.days')}</th>
          <th
            className="text-right"
            style={{ width: 160 }}
            aria-sort={ariaSort('realisedPnl')}
          >
            {sortableHeader('realisedPnl', t('positions.realisedPnl'), 'right')}
          </th>
          <th className="text-right" style={{ width: 100 }}>
            {t('positions.return')}
          </th>
          <th className="text-right" style={{ width: 100 }}>
            {t('positions.returnR')}
          </th>
          <th style={{ width: 52 }}></th>
        </tr>
      </thead>
      <tbody>
        {positions.map((position) => {
          const isSelected = selectedIds.has(position.id);
          const days = holdingDays(position);

          return (
            <tr
              key={position.id}
              className={cn(
                'cursor-pointer',
                isSelected && 'bg-primary/[0.05]',
              )}
              onClick={() => onView(position)}
            >
              <td onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={isSelected}
                  onCheckedChange={(checked) =>
                    onToggleSelect(position.id, !!checked)
                  }
                />
              </td>
              <td>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-bold tracking-[0.01em] tabular-nums">
                      {position.ticker}
                    </span>
                    <Pill variant="asset">{position.assetType}</Pill>
                    <Pill variant="currency">{position.currency}</Pill>
                  </div>
                  {position.assetName && (
                    <span
                      className="block max-w-[220px] truncate text-xs leading-tight text-fg-muted"
                      title={position.assetName}
                    >
                      {position.assetName}
                    </span>
                  )}
                  {position.tags.length > 0 && (
                    <TagDisplay
                      tags={tags}
                      selectedTagIds={position.tags}
                      maxVisible={3}
                    />
                  )}
                </div>
              </td>
              <td>{dateStack(position.avgEntryPrice, position.entryDate)}</td>
              <td>
                {dateStack(position.avgExitPrice, position.lastTransactionDate)}
              </td>
              <td>
                {days !== null ? (
                  <span className="inline-flex items-center rounded-full bg-surface-sunken px-2 py-px text-[11px] font-semibold tabular-nums text-fg-muted">
                    {t('positions.daysShort', { days })}
                  </span>
                ) : (
                  <span className="text-fg-muted">--</span>
                )}
              </td>
              <td className="text-right">
                {renderPnl(position.realisedPnl, position.currency)}
              </td>
              <td className="text-right">{renderReturn(position)}</td>
              <td className="text-right">{renderReturnR(position)}</td>
              <td onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="ds-row-action"
                  onClick={() => onAddTransaction(position.id)}
                  title={t('actions.addTransaction')}
                  aria-label={t('actions.addTransaction')}
                >
                  <ArrowDownUp className="h-4 w-4" />
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  // ── Per-row cell renderers ────────────────────────────────────────────────

  // Price over date, left-aligned (the design's cp-date-stack). Price falls to
  // "--" when the lifetime aggregate is unavailable; date to "--" when missing.
  function dateStack(price: Decimal | null, isoDate: string | null) {
    return (
      <div className="flex flex-col gap-px leading-tight">
        <span className="text-[12.5px] font-medium tabular-nums text-fg">
          {mask(formatPriceCompact(price))}
        </span>
        <span className="text-[11px] tabular-nums text-fg-muted">
          {isoDate ? formatDate(new Date(isoDate), tz) : '--'}
        </span>
      </div>
    );
  }

  // Realized P&L: base-currency main line + position-currency sub line. FX
  // missing → local value as the main line (never dropped/fabricated).
  function renderPnl(value: Decimal, currency: string) {
    const base = toBaseCurrency(value, currency, baseCurrency, fxRates);
    const showSub = currency !== baseCurrency && base !== null;
    const mainVal = base ?? value;
    const mainCcy = base !== null ? baseCurrency : currency;
    const tone = value.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <div className="flex flex-col items-end gap-0.5 leading-tight tabular-nums">
        <span className={cn('font-semibold', tone)}>
          {mask(formatCurrency(mainVal, mainCcy, { showPositiveSign: true }))}
        </span>
        {showSub && (
          <span className="text-[11px] text-fg-muted opacity-80">
            {mask(formatCurrency(value, currency, { showPositiveSign: true }))}
          </span>
        )}
      </div>
    );
  }

  // Return %: realisedPnl ÷ cost basis. Muted "--" when the aggregates are
  // missing (never a fabricated 0).
  function renderReturn(position: ClosedPosition) {
    const frac = closedReturnPercentFraction(position);
    if (frac === null) {
      return <span className="text-fg-muted tabular-nums">--</span>;
    }
    const tone = frac.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <span className={cn('font-semibold tabular-nums', tone)}>
        {formatPercent(frac.times(100), { showPositiveSign: true })}
      </span>
    );
  }

  // Return (R): realisedPnl(→base) ÷ rValue. Muted "--" when FX or R missing.
  function renderReturnR(position: ClosedPosition) {
    const r = closedReturnR(position, baseCurrency, fxRates, rValue);
    if (r === null) {
      return <span className="text-fg-muted tabular-nums">--</span>;
    }
    const tone = r.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <span className={cn('font-semibold tabular-nums', tone)}>
        {formatReturnR(r)}
      </span>
    );
  }
}
