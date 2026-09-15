import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair } from 'lucide-react';
import { OpenPosition, Tag } from '../../types';
import { Card } from '../ds';
import { cn } from '../ds-primitives/utils';
import {
  averageCostPrice,
  benchmarkDiffFraction,
  benchmarkReturnFraction,
  dilutedCostPrice,
  formatCurrency,
  formatNumberClean,
  formatPercent,
  formatPriceCompact,
  positionReturnFraction,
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
import type { DeltaMode } from './PositionTable';
import {
  CardActions,
  CardIdentity,
  CardPnl,
  CardStat,
  StatSub,
  StatValue,
} from './PositionCardParts';

interface OpenPositionCardProps {
  position: OpenPosition;
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  /** Global %/amount toggle for the "Last" delta (shared across the list). */
  deltaMode: DeltaMode;
  onToggleDeltaMode: () => void;
  onView: () => void;
  onAddTransaction: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for an open position — the stacked equivalent of one
 * `PositionTable` row. Identity + total P&L lead; a 3-up stat grid reflows the
 * Last / vs-Benchmark / %NAV columns; the meta row and both dates anchor the
 * bottom (Qty · Avg cost · Diluted cost · Stop). Numbers reuse the exact
 * desktop helpers so the two views never drift.
 */
export const OpenPositionCard = memo(function OpenPositionCard({
  position,
  tags,
  baseCurrency,
  fxRates,
  deltaMode,
  onToggleDeltaMode,
  onView,
  onAddTransaction,
  onDelete,
}: OpenPositionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask, masked } = useMasking();

  const currency = position.currency;
  const currentStop = position.currentStopLoss ?? position.initialStopLoss;
  const lastTxn = position.lastTransactionDate;

  // Distance from the target allocation, in words ("8.10 above target" /
  // "5.43 below target" / "On target") — the mobile equivalent of the desktop
  // tooltip. `null` when not computable OR while amounts are masked (the delta
  // is a quantity; the helper owns that gate), so the line is simply omitted.
  const targetDeltaText = targetDeltaLabel(
    targetQuantityDelta(
      position.quantity,
      position.percentOfNav,
      position.targetNavPercent,
    ),
    t,
    masked,
  );

  return (
    <Card
      flush
      className="flex cursor-pointer flex-col gap-3 px-[15px] py-3.5 transition-transform active:scale-[0.99]"
      onClick={onView}
    >
      {/* Identity + lead P&L */}
      <div className="flex items-start justify-between gap-3">
        <CardIdentity
          ticker={position.ticker}
          assetType={position.assetType}
          currency={currency}
          assetName={position.assetName}
          tagIds={position.tags}
          tags={tags}
        />
        <CardPnl
          value={position.totalPnl}
          currency={currency}
          baseCurrency={baseCurrency}
          fxRates={fxRates}
        />
      </div>

      {/* Stat grid — Last · vs Benchmark · % NAV (desktop columns, reflowed) */}
      <div className="grid grid-cols-3 gap-2.5 border-t border-border pt-[11px]">
        <CardStat label={t('positions.last')}>
          <StatValue>
            {keepVisible(formatPriceCompact(position.currentPrice))}
          </StatValue>
          {renderDelta()}
        </CardStat>

        <CardStat label={t('positions.performance')} align="center">
          {renderBenchmark()}
        </CardStat>

        <CardStat label={t('positions.percentNAV')} align="right">
          <StatValue>
            {/* Null while any position's live price is missing (NAV
                unknowable) — a bare muted gap, not "--%". */}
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
          </StatValue>
          {/* User's target allocation (muted, with a target icon) under the
              live %NAV — only when set; a missing target shows nothing, never
              a fabricated 0. */}
          {position.targetNavPercent !== null && (
            <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-fg-muted">
              <Crosshair className="h-3 w-3 opacity-70" />
              {keepVisible(
                formatDecimal(position.targetNavPercent, {
                  minDp: 2,
                  maxDp: 2,
                  grouping: false,
                }),
              )}
              %
            </span>
          )}
          {/* Distance from target (rebalancing hint) — muted, only when set.
              Already null while amounts are masked (the helper owns the gate). */}
          {targetDeltaText !== null && (
            <span className="text-[11px] leading-tight tabular-nums text-fg-muted">
              {targetDeltaText}
            </span>
          )}
          <StatSub>
            {position.positionSizeInR !== null
              ? t('positions.sizeRShort', {
                  value: keepVisible(
                    formatNumberClean(position.positionSizeInR, 2),
                  ),
                })
              : '--'}
          </StatSub>
        </CardStat>
      </div>

      {/* Qty · Avg cost · Diluted cost · Stop (no hover on touch — when both
          costs show, the detail dialog explains them) */}
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-xs">
        <MetaItem label={t('positions.qty')}>
          {mask(formatNumberClean(position.quantity))}
        </MetaItem>
        <MetaItem label={t('positions.avgCost')}>
          {mask(formatPriceCompact(averageCostPrice(position)))}
        </MetaItem>
        {/* Only when it prints differently from the average cost. */}
        {showsDilutedCost(position) && (
          <MetaItem label={t('positions.dilutedCost')}>
            {mask(formatPriceCompact(dilutedCostPrice(position)))}
          </MetaItem>
        )}
        <MetaItem label={t('positions.currStop')}>
          {currentStop ? keepVisible(formatPriceCompact(currentStop)) : '--'}
        </MetaItem>
      </div>

      {/* Entry · Last txn dates + per-card actions */}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
        <div className="flex min-w-0 items-center gap-2 text-[11.5px] tabular-nums">
          <span className="truncate">
            <span className="text-fg-muted">{t('positions.entry')}</span>{' '}
            {formatDate(new Date(position.entryDate), tz)}
          </span>
          <span className="text-border-stronger">·</span>
          <span className="truncate">
            <span className="text-fg-muted">{t('positions.lastTxn')}</span>{' '}
            {lastTxn ? formatDate(new Date(lastTxn), tz) : '--'}
          </span>
        </div>
        <CardActions onAddTransaction={onAddTransaction} onDelete={onDelete} />
      </div>
    </Card>
  );

  // ── Cell renderers ─────────────────────────────────────────────────────────

  // "Last" price delta: % mode → changePercent (a fraction); amount mode →
  // change (absolute, position currency; null for CRYPTO). Null change renders
  // a muted gap, never a fabricated 0. Tap flips the mode for the whole list.
  function renderDelta() {
    const cp = position.changePercent;
    if (cp === null) {
      return (
        <span className="text-[11.5px] tabular-nums text-fg-muted">--</span>
      );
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
          'self-start text-[11.5px] font-semibold tabular-nums',
          tone,
        )}
      >
        {text}
      </button>
    );
  }

  // "Performance": the position's OWN return % headline, then a sub line sharing
  // the Δ vs benchmark (the alpha) and the benchmark's own return under its
  // ticker — the desktop column's three figures reflowed for the card. Muted gap
  // when the live price (hence position return) is missing; an unavailable Δ /
  // benchmark return shows "--", never a fabricated 0.
  function renderBenchmark() {
    const posRet = positionReturnFraction(position);
    if (posRet === null) {
      return (
        <span className="text-[14px] font-semibold tabular-nums text-fg-muted">
          --
        </span>
      );
    }
    const benchRet = benchmarkReturnFraction(position);
    const diff = benchmarkDiffFraction(position);
    const tone = posRet.gte(0) ? 'up' : 'down';
    const diffTone =
      diff === null
        ? 'text-fg-muted'
        : diff.gte(0)
          ? 'fg-price-up'
          : 'fg-price-down';
    return (
      <>
        <StatValue tone={tone}>
          {formatPercent(posRet.times(100), { showPositiveSign: true })}
        </StatValue>
        {position.benchmark ? (
          // Δ and the benchmark always share ONE row (never wrap) — owner's
          // explicit preference over the design's wrapping sub-line.
          <span className="flex items-baseline justify-center gap-x-1.5 whitespace-nowrap text-[11px] font-medium tabular-nums">
            <span className={cn('font-semibold', diffTone)}>
              <span className="text-[9px] font-bold opacity-65">Δ</span>{' '}
              {diff !== null
                ? formatPercent(diff.times(100), { showPositiveSign: true })
                : '--'}
            </span>
            <span className="text-fg-muted">
              <span className="font-semibold">{position.benchmark}</span>{' '}
              {benchRet !== null
                ? formatPercent(benchRet.times(100), { showPositiveSign: true })
                : '--'}
            </span>
          </span>
        ) : null}
      </>
    );
  }
});

function MetaItem({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <span>
      <span className="text-fg-muted">{label}</span>{' '}
      <span className="tabular-nums">{children}</span>
    </span>
  );
}
