import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  ArrowUpDown,
  Crosshair,
} from 'lucide-react';
import { Position, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { Checkbox } from '../ds-primitives/checkbox';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../ds-primitives/tooltip';
import { Pill } from '../ds';
import {
  benchmarkDiffFraction,
  benchmarkReturnFraction,
  averageCostPrice,
  dilutedCostPrice,
  formatCurrency,
  formatNumberClean,
  formatPercent,
  formatPriceCompact,
  positionReturnFraction,
  toBaseCurrency,
} from '../../utils/calculations';
import { showsDilutedCost } from './positionCostDisplay';
import { formatDecimal } from '../../utils/decimal';
import {
  targetDeltaLabel,
  targetQuantityDelta,
} from '../../utils/positionTargetNav';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';
import { keepVisible } from '../../utils/masking';
import { TagDisplay } from '../TagDisplay';
import { ManualPriceEditor } from './ManualPriceEditor';
import { cn } from '../ds-primitives/utils';

export type OpenPositionSortBy =
  | 'entryDate'
  | 'lastTransactionDate'
  | 'totalPnl'
  | 'positionReturn'
  | 'benchmarkDiff'
  | 'percentOfNav'
  | 'targetNavPercent'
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
  /** `null` → no explicit sort; rows render in the parent's default order. */
  sortBy: OpenPositionSortBy | null;
  sortDir: OpenPositionSortDir;
  onSortChange: (sortBy: OpenPositionSortBy) => void;
  /**
   * The Performance header's own 4-state cycle (position % desc → asc → Δ desc →
   * asc → loop). Separate from `onSortChange` because one header drives two sort
   * keys (`positionReturn` + `benchmarkDiff`).
   */
  onPerfCycle: () => void;
  /**
   * The %NAV header's own 4-state cycle (% NAV desc → asc → target % desc →
   * asc → loop). Separate from `onSortChange` because one header drives two
   * sort keys (`percentOfNav` + `targetNavPercent`).
   */
  onNavCycle: () => void;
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
  sortBy,
  sortDir,
  onSortChange,
  onPerfCycle,
  onNavCycle,
  deltaMode,
  onToggleDeltaMode,
}: PositionTableProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask, masked } = useMasking();

  // WAI-ARIA sort state for a sortable <th>: the active column announces its
  // direction, the rest stay "none" (sortable, not sorted). For the two
  // cycle headers / the split date header, the <th> reflects whichever of its
  // keys is active.
  const ariaSort = (...columns: OpenPositionSortBy[]) =>
    sortBy !== null && columns.includes(sortBy)
      ? sortDir === 'asc'
        ? ('ascending' as const)
        : ('descending' as const)
      : ('none' as const);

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

  // Performance header: ONE header that cycles four sort states on each click
  // (position % desc → asc → Δ-vs-benchmark desc → asc → loop, owned by the
  // parent's `onPerfCycle`). The label itself names the active metric —
  // "Performance" while sorting by the position's own return or when this column
  // isn't the sort key, and "vs Benchmark" only while sorting by the Δ.
  const perfHeader = () => {
    const isPos = sortBy === 'positionReturn';
    const isDiff = sortBy === 'benchmarkDiff';
    const active = isPos || isDiff;
    const label = isDiff
      ? t('positions.vsBenchmark')
      : t('positions.performance');
    return (
      <button
        type="button"
        onClick={onPerfCycle}
        data-active={active ? 'true' : 'false'}
        className="ds-th-sort ds-th-sort--right"
        title={t('positions.perfSortHint')}
        // The 4-state cycle is invisible to a screen reader (the title hint is
        // hover-only), so the accessible name spells it out alongside the
        // current metric.
        aria-label={`${label} — ${t('positions.perfSortHint')}`}
      >
        {label}
        {active ? (
          sortDir === 'asc' ? (
            <ArrowUp className="h-3 w-3 text-primary" />
          ) : (
            <ArrowDown className="h-3 w-3 text-primary" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-40" />
        )}
      </button>
    );
  };

  // %NAV header: ONE header cycling four sort states per click (% of NAV desc →
  // asc → target-allocation % desc → asc → loop, owned by the parent's
  // `onNavCycle`). The label names the active metric — "% NAV" while sorting by
  // the live allocation or when this column isn't the sort key, and "Target %"
  // only while sorting by the user's target allocation.
  const navHeader = () => {
    const isNav = sortBy === 'percentOfNav';
    const isTarget = sortBy === 'targetNavPercent';
    const active = isNav || isTarget;
    const label = isTarget
      ? t('positions.targetPercent')
      : t('positions.percentNAV');
    return (
      <button
        type="button"
        onClick={onNavCycle}
        data-active={active ? 'true' : 'false'}
        className="ds-th-sort ds-th-sort--right"
        title={t('positions.navSortHint')}
        // Same 4-state cycle as the Performance header — announce it.
        aria-label={`${label} — ${t('positions.navSortHint')}`}
      >
        {label}
        {active ? (
          sortDir === 'asc' ? (
            <ArrowUp className="h-3 w-3 text-primary" />
          ) : (
            <ArrowDown className="h-3 w-3 text-primary" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-40" />
        )}
      </button>
    );
  };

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
        // One <th> carries two sort keys, so its aria-sort alone can't say
        // WHICH date it refers to — aria-current marks the active key.
        aria-current={sortBy === column || undefined}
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
          <th
            style={{ width: 132 }}
            aria-sort={ariaSort('entryDate', 'lastTransactionDate')}
          >
            {dateHeader()}
          </th>
          <th>{t('positions.ticker')}</th>
          <th className="text-right">{t('positions.qty')}</th>
          <th className="text-right">{t('positions.cost')}</th>
          <th className="text-right">{t('positions.last')}</th>
          <th
            className="text-right"
            style={{ width: 150 }}
            aria-sort={ariaSort('totalPnl')}
          >
            {sortableHeader('totalPnl', t('positions.totalPnl'))}
          </th>
          <th
            className="text-right"
            style={{ width: 128 }}
            aria-sort={ariaSort('positionReturn', 'benchmarkDiff')}
          >
            {perfHeader()}
          </th>
          <th
            className="text-right"
            style={{ width: 104 }}
            aria-sort={ariaSort('percentOfNav', 'targetNavPercent')}
          >
            {navHeader()}
          </th>
          <th
            className="text-right"
            style={{ width: 88 }}
            aria-sort={ariaSort('positionSizeInR')}
          >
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
          const currentStop =
            position.currentStopLoss ?? position.initialStopLoss;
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
                {mask(formatNumberClean(position.quantity))}
              </td>
              <td className="text-right">{renderCost(position)}</td>
              <td className="text-right">
                <div className="flex flex-col items-end leading-tight">
                  {position.assetType === 'CUSTOM' ? (
                    // Manually-priced (ADR-51): the price cell edits in place.
                    <ManualPriceEditor
                      positionId={position.id}
                      currentPrice={position.currentPrice}
                      displayClassName="font-medium"
                      inputClassName="w-24 text-right"
                    />
                  ) : (
                    <span className="font-medium tabular-nums">
                      {keepVisible(formatPriceCompact(position.currentPrice))}
                    </span>
                  )}
                  {renderDelta(position, currency)}
                </div>
              </td>
              <td className="text-right">
                {renderPnl(position.totalPnl, currency)}
              </td>
              <td className="text-right">{renderBenchmark(position)}</td>
              <td className="text-right">{renderNav(position)}</td>
              <td className="text-right tabular-nums">
                {position.positionSizeInR !== null
                  ? `${keepVisible(formatNumberClean(position.positionSizeInR, 2))}R`
                  : '--'}
              </td>
              <td className="text-right tabular-nums">
                {currentStop
                  ? keepVisible(formatPriceCompact(currentStop))
                  : '--'}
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
      // Day change stays visible while masked — it doesn't reveal the
      // portfolio's absolute size.
      text = keepVisible(
        formatCurrency(position.change, currency, {
          showPositiveSign: true,
        }),
      );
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
  // Unrealised P&L columns. Null = no current price → the unrealised leg is
  // unknowable → a muted gap, never a fabricated 0.
  function renderPnl(value: Decimal | null, currency: string) {
    if (value === null) {
      return <span className="text-fg-muted tabular-nums">--</span>;
    }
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

  // "Cost" cell — average cost (what the units held now cost, incl. fees) on
  // top, the diluted cost (break-even after the P&L already taken, ADR-77)
  // muted beneath it ONLY when it prints differently. Two lines → hovering
  // explains both (meaning only, never a repeat of the values, so nothing in
  // the tooltip needs masking). One line → a plain cell with no hover.
  function renderCost(position: Position) {
    const average = (
      <span className="font-medium tabular-nums">
        {mask(formatPriceCompact(averageCostPrice(position)))}
      </span>
    );
    if (!showsDilutedCost(position)) return average;
    return (
      <Tooltip delayDuration={300}>
        <TooltipTrigger asChild>
          <div className="flex cursor-default flex-col items-end gap-0.5 leading-tight tabular-nums">
            {average}
            <span className="text-[11px] text-fg-muted">
              {mask(formatPriceCompact(dilutedCostPrice(position)))}
            </span>
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-[280px]">
          <div className="flex flex-col gap-1.5">
            <span>
              <span className="font-semibold">{t('positions.avgCost')}</span>
              {' — '}
              {t('positions.avgCostHint')}
            </span>
            <span className="text-primary-fg/75">
              <span className="font-semibold">
                {t('positions.dilutedCost')}
              </span>
              {' — '}
              {t('positions.dilutedCostHint')}
            </span>
          </div>
        </TooltipContent>
      </Tooltip>
    );
  }

  // "% NAV" cell — the live allocation headline, then the user's target
  // allocation beneath it (muted, with a target icon) when one is set. A target
  // is a raw stored reference value, NOT computed; missing → the line is simply
  // omitted (never a fabricated 0). Whichever metric the table is sorted by gets
  // the soft primary pill so the cell agrees with the header label.
  function renderNav(position: Position) {
    const pill =
      'rounded-[5px] bg-primary-soft px-1.5 py-px ring-1 ring-inset ring-primary/25';
    const target = position.targetNavPercent;
    const targetText =
      target !== null
        ? `${keepVisible(formatDecimal(target, { minDp: 2, maxDp: 2, grouping: false }))}%`
        : null;
    // How far the current quantity sits from target, in words ("8.10 above
    // target" / "5.43 below target" / "On target"). `null` when not computable
    // OR while amounts are masked (the delta is a quantity; the helper owns
    // that gate) — the tooltip then shows only the target line, never a
    // fabricated 0.
    const deltaText =
      target !== null
        ? targetDeltaLabel(
            targetQuantityDelta(
              position.quantity,
              position.percentOfNav,
              position.targetNavPercent,
            ),
            t,
            masked,
          )
        : null;
    return (
      <div className="flex flex-col items-end gap-0.5 leading-tight tabular-nums">
        <span className={cn('font-medium', sortBy === 'percentOfNav' && pill)}>
          {/* Null while any position's live price is missing (NAV unknowable)
              — a bare muted gap, not "--%". */}
          {position.percentOfNav !== null ? (
            <>
              {keepVisible(
                formatDecimal(position.percentOfNav, {
                  minDp: 2,
                  maxDp: 2,
                  grouping: false,
                }),
              )}
              %
            </>
          ) : (
            '--'
          )}
        </span>
        {targetText !== null && (
          <Tooltip delayDuration={300}>
            <TooltipTrigger asChild>
              <span
                className={cn(
                  'inline-flex cursor-default items-center gap-1 text-[11px] text-fg-muted',
                  sortBy === 'targetNavPercent' && pill,
                )}
              >
                <Crosshair className="h-3 w-3 opacity-70" />
                {targetText}
              </span>
            </TooltipTrigger>
            <TooltipContent>
              <div className="flex flex-col gap-0.5">
                <span>
                  {t('positions.targetTooltip', { value: targetText })}
                </span>
                {/* Already null while amounts are masked (the helper owns the
                    gate — the delta is a quantity). */}
                {deltaText !== null && (
                  <span className="tabular-nums text-primary-fg/75">
                    {deltaText}
                  </span>
                )}
              </div>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    );
  }

  // "Performance" cell — three right-aligned figures (design's .perf-cell):
  //   1) the position's OWN lifetime return % (total P&L ÷ money put in,
  //      ADR-77) — the anchor headline
  //   2) Δ vs benchmark (the alpha) — position% − benchmark%
  //   3) the benchmark's own window return, under its ticker
  // Whichever metric the table is sorted by gets a soft primary pill so the cell
  // agrees with the header label. Lines 2+3 only render when a benchmark is set;
  // an unavailable Δ / benchmark return shows "--", never a fabricated 0.
  function renderBenchmark(position: Position) {
    const posRet = positionReturnFraction(position);
    if (posRet === null) {
      return <span className="text-fg-muted tabular-nums">--</span>;
    }
    const benchRet = benchmarkReturnFraction(position);
    const diff = benchmarkDiffFraction(position);
    const posTone = posRet.gte(0) ? 'fg-price-up' : 'fg-price-down';
    const diffTone =
      diff === null
        ? 'text-fg-muted'
        : diff.gte(0)
          ? 'fg-price-up'
          : 'fg-price-down';
    // Soft pill marking the active-sort metric (design's .sort-pos / .sort-diff).
    const pill =
      'rounded-[5px] bg-primary-soft px-1.5 py-px ring-1 ring-inset ring-primary/25';
    // The Δ figure, plus a hover tooltip spelling out the comparison in words
    // ("+12.34% compared to SPY"). Only wrap a real Δ — an unavailable one ("--")
    // gets no tooltip.
    const diffText =
      diff !== null
        ? formatPercent(diff.times(100), { showPositiveSign: true })
        : null;
    const deltaSpan = (
      <span
        className={cn(
          'inline-flex items-baseline gap-1 text-[11.5px] font-semibold tracking-[-0.005em]',
          diffTone,
          sortBy === 'benchmarkDiff' && pill,
          diffText !== null && 'cursor-default',
        )}
      >
        <span className="text-[9.5px] font-bold opacity-65">Δ</span>
        {diffText ?? '--'}
      </span>
    );
    const deltaNode =
      diffText !== null ? (
        <Tooltip delayDuration={300}>
          <TooltipTrigger asChild>{deltaSpan}</TooltipTrigger>
          <TooltipContent>
            {t('positions.deltaTooltip', {
              delta: diffText,
              benchmark: position.benchmark,
            })}
          </TooltipContent>
        </Tooltip>
      ) : (
        deltaSpan
      );
    return (
      <div className="flex flex-col items-end gap-0.5 leading-tight tabular-nums">
        <span
          className={cn(
            'text-[13px] font-semibold tracking-[-0.005em]',
            posTone,
            sortBy === 'positionReturn' && pill,
          )}
        >
          {formatPercent(posRet.times(100), { showPositiveSign: true })}
        </span>
        {position.benchmark && (
          <>
            {deltaNode}
            <span className="inline-flex items-baseline gap-1.5 text-[10.5px] font-medium text-fg-muted">
              <span className="text-[10px] font-bold uppercase tracking-[0.06em] opacity-85">
                {position.benchmark}
              </span>
              {benchRet !== null
                ? formatPercent(benchRet.times(100), { showPositiveSign: true })
                : '--'}
            </span>
          </>
        )}
      </div>
    );
  }
}
