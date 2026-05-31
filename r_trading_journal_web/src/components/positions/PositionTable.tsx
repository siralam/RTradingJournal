import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowLeftRight, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Position, PositionMetadata, Tag } from '../../types';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ds-primitives/table';
import { Checkbox } from '../ds-primitives/checkbox';
import { Button } from '../ds-primitives/button';
import { TypeBadge } from '../ds-primitives/type-badge';
import {
  benchmarkReturnFraction,
  formatCurrency,
  formatNumberClean,
  formatPercent,
  formatPriceCompact,
  positionAlphaFraction,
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
  | 'unrealisedPnl'
  | 'alpha'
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

  const renderSortIcon = (column: OpenPositionSortBy) => {
    if (column !== sortBy) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5" />
    );
  };

  const renderSortableHeader = (
    column: OpenPositionSortBy,
    label: string,
    align: 'left' | 'right' = 'right',
  ) => (
    <button
      type="button"
      onClick={() => onSortChange(column)}
      className={`inline-flex items-center gap-1 hover:text-fg transition-colors ${align === 'right' ? 'justify-end w-full' : ''}`}
    >
      {label}
      {renderSortIcon(column)}
    </button>
  );

  // Date column header — two clickable options (Entry · Last txn). The active
  // one shows the sort arrow; clicking it cycles direction, clicking the other
  // swaps which date is the sort key (and which date each row renders).
  const renderDateHeader = () => {
    const Opt = ({
      column,
      label,
    }: {
      column: OpenPositionSortBy;
      label: string;
    }) => {
      const active = sortBy === column;
      return (
        <button
          type="button"
          onClick={() => onSortChange(column)}
          className={cn(
            'inline-flex items-center gap-0.5 hover:text-fg transition-colors',
            active && 'text-fg font-medium',
          )}
        >
          {label}
          {active &&
            (sortDir === 'asc' ? (
              <ArrowUp className="h-3 w-3" />
            ) : (
              <ArrowDown className="h-3 w-3" />
            ))}
        </button>
      );
    };
    return (
      <span className="inline-flex items-center gap-1">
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
    <div className="overflow-x-auto hidden md:block -mx-6">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10 pl-6">
              <Checkbox
                checked={
                  selectAllIndeterminate ? 'indeterminate' : selectAllChecked
                }
                onCheckedChange={(checked) => onSelectAllChange(!!checked)}
              />
            </TableHead>
            <TableHead className="w-[130px]">{renderDateHeader()}</TableHead>
            <TableHead>{t('positions.ticker')}</TableHead>
            <TableHead className="text-right">{t('positions.qty')}</TableHead>
            <TableHead className="text-right w-[96px]">
              {t('positions.cost')}
            </TableHead>
            <TableHead className="text-right w-[110px]">
              {t('positions.last')}
            </TableHead>
            <TableHead className="text-right w-[150px]">
              {renderSortableHeader(
                'unrealisedPnl',
                t('positions.unrealizedPnl'),
              )}
            </TableHead>
            <TableHead className="text-right w-[110px]">
              {renderSortableHeader('alpha', t('positions.vsBenchmark'))}
            </TableHead>
            <TableHead className="text-right w-[92px]">
              {renderSortableHeader('percentOfNav', t('positions.percentNAV'))}
            </TableHead>
            <TableHead className="text-right w-[88px]">
              {renderSortableHeader('positionSizeInR', t('positions.sizeR'))}
            </TableHead>
            <TableHead className="text-right w-[84px]">
              {t('positions.currStop')}
            </TableHead>
            <TableHead className="w-12 pr-6"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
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
              <TableRow
                key={position.id}
                className={cn(
                  'cursor-pointer transition-colors',
                  isSelected
                    ? 'bg-primary/[0.06]'
                    : 'hover:bg-surface-sunken/50',
                )}
                onClick={() => onView(position)}
              >
                <TableCell
                  className="w-10 pl-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Checkbox
                    checked={isSelected}
                    onCheckedChange={(checked) =>
                      onToggleSelect(position.id, !!checked)
                    }
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap tabular-nums text-fg-muted">
                  {rawDate ? formatDate(new Date(rawDate), tz) : '--'}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium">{position.ticker}</span>
                    <TypeBadge variant={position.assetType} />
                    <span className="text-[10.5px] font-medium text-fg-muted">
                      {currency}
                    </span>
                  </div>
                  {position.tags.length > 0 && (
                    <div className="mt-1.5">
                      <TagDisplay
                        tags={tags}
                        selectedTagIds={position.tags}
                        maxVisible={3}
                      />
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatNumberClean(position.quantity)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatPriceCompact(position.avgEntry)}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex flex-col items-end leading-tight">
                    <span className="tabular-nums">
                      {formatPriceCompact(position.currentPrice)}
                    </span>
                    {renderDelta(position, currency)}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  {renderPnl(position, currency)}
                </TableCell>
                <TableCell className="text-right">
                  {renderBenchmark(position)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDecimal(position.percentOfNav, {
                    minDp: 2,
                    maxDp: 2,
                    grouping: false,
                  })}
                  %
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {position.positionSizeInR !== null
                    ? `${formatNumberClean(position.positionSizeInR, 2)}R`
                    : '--'}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {currentStop ? formatPriceCompact(currentStop) : '--'}
                </TableCell>
                <TableCell
                  className="w-12 pr-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    variant="quiet"
                    size="icon"
                    className="h-8 w-8 text-fg-muted hover:text-fg"
                    onClick={() => onAddTransaction(position.id)}
                    title={t('actions.addTransaction')}
                    aria-label={t('actions.addTransaction')}
                  >
                    <ArrowLeftRight className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );

  // ── Per-row cell renderers ────────────────────────────────────────────────

  // "Last" price delta: today's change. % mode → changePercent (a fraction),
  // amount mode → change (absolute, position currency; null for CRYPTO). Null
  // change/changePercent renders a muted gap, never a fabricated 0. Clicking
  // flips the mode for the whole list (global toggle).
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
      // CRYPTO has no absolute change from the provider — show a muted gap, and
      // keep the button clickable so the user can toggle back to %.
      text = '--';
      hasValue = false;
    }
    // Colour reflects the *displayed* value: a valueless "--" stays muted
    // rather than borrowing an up/down colour from the percent it isn't showing.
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
          'text-[11px] tabular-nums hover:underline underline-offset-2',
          tone,
        )}
      >
        {text}
      </button>
    );
  }

  // Unrealized P&L: base-currency main line + position-currency sub line.
  // When FX is unavailable, the local value becomes the main line (no sub) so
  // we never drop the number or fabricate a converted value.
  function renderPnl(position: Position, currency: string) {
    const pnl = position.unrealisedPnl;
    const pnlBase = toBaseCurrency(pnl, currency, baseCurrency, fxRates);
    const showSub = currency !== baseCurrency && pnlBase !== null;
    const mainVal = pnlBase ?? pnl;
    const mainCcy = pnlBase !== null ? baseCurrency : currency;
    const tone = pnl.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <div className="flex flex-col items-end leading-tight">
        <span className={cn('tabular-nums', tone)}>
          {formatCurrency(mainVal, mainCcy, { showPositiveSign: true })}
        </span>
        {showSub && (
          <span className="text-[11px] text-fg-muted tabular-nums">
            {formatCurrency(pnl, currency, { showPositiveSign: true })}
          </span>
        )}
      </div>
    );
  }

  // "vs Benchmark" alpha: position return − benchmark return (both fractions).
  // Sub line shows the benchmark ticker + its own window return. Renders a
  // muted gap when no benchmark is set or prices are unavailable.
  function renderBenchmark(position: Position) {
    const alpha = positionAlphaFraction(position);
    if (alpha === null) {
      return <span className="tabular-nums text-fg-muted">--</span>;
    }
    const benchRet = benchmarkReturnFraction(position);
    const tone = alpha.gte(0) ? 'fg-price-up' : 'fg-price-down';
    return (
      <div className="flex flex-col items-end leading-tight">
        <span className={cn('tabular-nums', tone)}>
          {formatPercent(alpha.times(100), { showPositiveSign: true })}
        </span>
        <span className="text-[11px] text-fg-muted tabular-nums">
          <span className="font-medium">{position.benchmark}</span>{' '}
          {benchRet !== null
            ? formatPercent(benchRet.times(100), { showPositiveSign: true })
            : ''}
        </span>
      </div>
    );
  }
}
