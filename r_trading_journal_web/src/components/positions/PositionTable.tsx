import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowDownUp, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Position, PositionMetadata, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { Checkbox } from '../ds-primitives/checkbox';
import { Pill } from '../ds';
import {
  benchmarkReturnFraction,
  formatCurrency,
  formatNumberClean,
  formatPercent,
  formatPriceCompact,
  positionReturnFraction,
  toBaseCurrency,
} from '../../utils/calculations';
import { formatDecimal } from '../../utils/decimal';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { TagDisplay } from '../TagDisplay';
import { cn } from '../ds-primitives/utils';

export type OpenPositionSortBy =
  | 'entryDate'
  | 'lastTransactionDate'
  | 'totalPnl'
  | 'positionReturn'
  | 'percentOfNav'
  | 'positionSizeInR';
export type OpenPositionSortDir = 'asc' | 'desc';

/** Display mode for the per-row "Last" price delta — global across the list. */
export type DeltaMode = 'pct' | 'abs';

interface PositionTableProps {
  positions: Position[];
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  /**
   * Selected position IDs (NOT tickers — multiple positions can share a
   * ticker, e.g. a long-term and a swing position on AAPL, or a closed
   * AAPL alongside a fresh re-buy).
   */
  selectedIds: Set<string>;
  onToggleSelect: (id: string, checked: boolean) => void;
  selectAllChecked: boolean;
  selectAllIndeterminate?: boolean;
  onSelectAllChange: (checked: boolean) => void;
  onView: (position: Position) => void;
  onAddTransaction: (positionId: string) => void;
  positionMetadata: Record<string, PositionMetadata>;
  /** `null` → no explicit sort; rows render in the parent's default order. */
  sortBy: OpenPositionSortBy | null;
  sortDir: OpenPositionSortDir;
  onSortChange: (sortBy: OpenPositionSortBy) => void;
  /** Global %/amount toggle for the "Last" delta — flips the whole column. */
  deltaMode: DeltaMode;
  onToggleDeltaMode: () => void;
}

export function PositionTable({
  positions,
  tags,
  baseCurrency,
  fxRates,
  selectedIds,
  onToggleSelect,
  selectAllChecked,
  selectAllIndeterminate,
  onSelectAllChange,
  onView,
  onAddTransaction,
  positionMetadata,
  sortBy,
  sortDir,
  onSortChange,
  deltaMode,
  onToggleDeltaMode,
}: PositionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';

  const sortArrow = (column: OpenPositionSortBy) => {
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
    column: OpenPositionSortBy,
    label: string,
    align: 'left' | 'right' = 'right',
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

  // Split date header — Entry · Last txn. Active option shows the arrow;
  // clicking it flips direction, clicking the other swaps which date is the
  // sort key (and which date each row renders).
  const dateHeader = () => {
    const Opt = ({
      column,
      label,
    }: {
      column: OpenPositionSortBy;
      label: string;
    }) => (
      <button
        type="button"
        onClick={() => onSortChange(column)}
        data-active={sortBy === column ? 'true' : 'false'}
        className="ds-th-sort"
      >
        {label}
        {sortBy === column &&
          (sortDir === 'asc' ? (
            <ArrowUp className="h-3 w-3 text-primary" />
          ) : (
            <ArrowDown className="h-3 w-3 text-primary" />
          ))}
      </button>
    );
    return (
      <span className="inline-flex items-center gap-1.5">
        <Opt column="entryDate" label={t('positions.entry')} />
        <span className="text-fg-muted/40">·</span>
        <Opt column="lastTransactionDate" label={t('positions.lastTxn')} />
      </span>
    );
  };

  // Which date renders in the first column — follows whichever the user sorted
  // by (entryDate is the fallback for every non-date sort key).
  const dateField =
    sortBy === 'lastTransactionDate' ? 'lastTransactionDate' : 'entryDate';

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
          <th style={{ width: 132 }}>{dateHeader()}</th>
          <th>{t('positions.ticker')}</th>
          <th className="text-right">{t('positions.qty')}</th>
          <th className="text-right">{t('positions.cost')}</th>
          <th className="text-right">{t('positions.last')}</th>
          <th className="text-right" style={{ width: 150 }}>
            {sortableHeader('totalPnl', t('positions.totalPnl'))}
          </th>
          <th className="text-right" style={{ width: 116 }}>
            {sortableHeader('positionReturn', t('positions.vsBenchmark'))}
          </th>
          <th className="text-right" style={{ width: 92 }}>
            {sortableHeader('percentOfNav', t('positions.percentNAV'))}
          </th>
          <th className="text-right" style={{ width: 88 }}>
            {sortableHeader('positionSizeInR', t('positions.sizeR'))}
          </th>
          <th className="text-right" style={{ width: 84 }}>
            {t('positions.currStop')}
          </th>
          <th style={{ width: 52 }}></th>
        </tr>
      </thead>
      <tbody>
        {positions.map((position) => {
          const isSelected = selectedIds.has(position.id);
          const metadata = positionMetadata[position.ticker];
          const currentStop =
            metadata?.currentStopLoss ?? metadata?.initialStopLoss;
          const currency = position.currency;
          const rawDate =
            dateField === 'lastTransactionDate'
              ? position.lastTransactionDate
              : position.entryDate;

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
              <td className="whitespace-nowrap text-fg-muted tabular-nums">
                {rawDate ? formatDate(new Date(rawDate), tz) : '--'}
              </td>
              <td>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-bold tracking-[0.01em] tabular-nums">
                      {position.ticker}
                    </span>
                    <Pill variant="asset">{position.assetType}</Pill>
                    <Pill variant="currency">{currency}</Pill>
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
              <td className="text-right tabular-nums">
                {formatNumberClean(position.quantity)}
              </td>
              <td className="text-right tabular-nums">
                {formatPriceCompact(position.avgEntry)}
              </td>
              <td className="text-right">
                <div className="flex flex-col items-end leading-tight">
                  <span className="font-medium tabular-nums">
                    {formatPriceCompact(position.currentPrice)}
                  </span>
                  {renderDelta(position, currency)}
                </div>
              </td>
              <td className="text-right">
                {renderPnl(position.totalPnl, currency)}
              </td>
              <td className="text-right">{renderBenchmark(position)}</td>
              <td className="text-right tabular-nums">
                {formatDecimal(position.percentOfNav, {
                  minDp: 2,
                  maxDp: 2,
                  grouping: false,
                })}
                %
              </td>
              <td className="text-right tabular-nums">
                {position.positionSizeInR !== null
                  ? `${formatNumberClean(position.positionSizeInR, 2)}R`
                  : '--'}
              </td>
              <td className="text-right tabular-nums">
                {currentStop ? formatPriceCompact(currentStop) : '--'}
              </td>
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

  // "Last" price delta: today's change. % mode → changePercent (a fraction),
  // amount mode → change (absolute, position currency; null for CRYPTO). A null
  // change renders a muted gap, never a fabricated 0. Clicking flips the mode
  // for the whole list (global toggle).
  function renderDelta(position: Position, currency: string) {
    const cp = position.changePercent;
    if (cp === null) {
      return <span className="text-[11px] text-fg-muted tabular-nums">--</span>;
    }
    let text: string;
    let hasValue: boolean;
    if (deltaMode === 'pct') {
      text = formatPercent(cp.times(100), { showPositiveSign: true });
      hasValue = true;
    } else if (position.change !== null) {
      text = formatCurrency(position.change, currency, {
        showPositiveSign: true,
      });
      hasValue = true;
    } else {
      text = '--';
      hasValue = false;
    }
    const tone = !hasValue
      ? 'text-fg-muted'
      : cp.gt(0)
        ? 'fg-price-up'
        : cp.lt(0)
          ? 'fg-price-down'
          : 'text-fg-muted';
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleDeltaMode();
        }}
        title={t('positions.toggleDelta')}
        className={cn(
          // Shrink-to-fit inside the `items-end` cell; `-mr-1` pulls the `px-1`
          // hover padding into the cell gutter so the delta text aligns
          // flush-right with the price above it.
          'mt-0.5 -mr-1 select-none rounded px-1 text-[11px] font-medium tabular-nums hover:bg-surface-sunken',
          tone,
        )}
      >
        {text}
      </button>
    );
  }

  // A P&L value rendered as base-currency main line + position-currency sub
  // line. FX-missing falls back to the local value as the main line (never
  // dropped, never a fabricated conversion). Used for both Total and
  // Unrealised P&L columns.
  function renderPnl(value: Decimal, currency: string) {
    const base = toBaseCurrency(value, currency, baseCurrency, fxRates);
    const showSub = currency !== baseCurrency && base !== null;
    const mainVal = base ?? value;
    const mainCcy = base !== null ? baseCurrency : currency;
    const tone = value.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <div className="flex flex-col items-end gap-0.5 leading-tight tabular-nums">
        <span className={cn('font-semibold', tone)}>
          {formatCurrency(mainVal, mainCcy, { showPositiveSign: true })}
        </span>
        {showSub && (
          <span className="text-[11px] text-fg-muted opacity-80">
            {formatCurrency(value, currency, { showPositiveSign: true })}
          </span>
        )}
      </div>
    );
  }

  // "vs Benchmark": the position's OWN return % (last vs entry) on top, with the
  // benchmark ticker + its window return beneath for comparison — no diff/alpha.
  // Muted gap when the live price (hence position return) is unavailable.
  function renderBenchmark(position: Position) {
    const posRet = positionReturnFraction(position);
    if (posRet === null) {
      return <span className="text-fg-muted tabular-nums">--</span>;
    }
    const benchRet = benchmarkReturnFraction(position);
    const tone = posRet.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <div className="flex flex-col items-end gap-0.5 leading-tight tabular-nums">
        <span className={cn('font-semibold', tone)}>
          {formatPercent(posRet.times(100), { showPositiveSign: true })}
        </span>
        {position.benchmark ? (
          <span className="text-[11px] text-fg-muted">
            <span className="font-semibold">{position.benchmark}</span>{' '}
            {benchRet !== null
              ? formatPercent(benchRet.times(100), { showPositiveSign: true })
              : '--'}
          </span>
        ) : null}
      </div>
    );
  }
}
