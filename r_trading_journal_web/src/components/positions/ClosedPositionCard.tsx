import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { ClosedPosition, Tag } from '../../types';
import { Decimal } from '../../utils/decimal';
import { Card } from '../ds';
import { cn } from '../ds-primitives/utils';
import {
  closedReturnPercentFraction,
  closedReturnR,
  formatPercent,
  formatPriceCompact,
  formatReturnR,
  holdingDays,
} from '../../utils/calculations';
import { formatDate } from '../../utils/datetime';
import { useUserTimezone } from '../../hooks';
import { useMasking } from '../../masking-context';
import {
  CardActions,
  CardIdentity,
  CardPnl,
  CardStat,
  DaysPill,
  StatSub,
  StatValue,
} from './PositionCardParts';

interface ClosedPositionCardProps {
  position: ClosedPosition;
  tags: Tag[];
  baseCurrency: string;
  fxRates: Record<string, number> | null;
  /** Portfolio 1R size (base currency) for Return (R). Null → Return (R) "--". */
  rValue: Decimal | null;
  onView: () => void;
  onAddTransaction: () => void;
  onDelete: () => void;
}

/**
 * Mobile card for a closed position — the stacked equivalent of one
 * `ClosedPositionTable` row. Realised P&L leads; Entry → Exit reads as a
 * left-to-right flow with the holding period in the middle; the two return
 * measures anchor the bottom beside the per-card actions.
 */
export const ClosedPositionCard = memo(function ClosedPositionCard({
  position,
  tags,
  baseCurrency,
  fxRates,
  rValue,
  onView,
  onAddTransaction,
  onDelete,
}: ClosedPositionCardProps) {
  const { t } = useTranslation();
  const tz = useUserTimezone() ?? 'UTC';
  const { mask } = useMasking();

  const days = holdingDays(position);

  return (
    <Card
      flush
      className="flex cursor-pointer flex-col gap-3 px-[15px] py-3.5 transition-transform active:scale-[0.99]"
      onClick={onView}
    >
      {/* Identity + lead realised P&L */}
      <div className="flex items-start justify-between gap-3">
        <CardIdentity
          ticker={position.ticker}
          assetType={position.assetType}
          currency={position.currency}
          assetName={position.assetName}
          tagIds={position.tags}
          tags={tags}
        />
        <CardPnl
          value={position.realisedPnl}
          currency={position.currency}
          baseCurrency={baseCurrency}
          fxRates={fxRates}
        />
      </div>

      {/* Entry → Exit flow */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 border-t border-border pt-[11px]">
        <CardStat label={t('positions.entry')}>
          <StatValue>
            {mask(formatPriceCompact(position.avgEntryPrice))}
          </StatValue>
          <StatSub>{formatDate(new Date(position.entryDate), tz)}</StatSub>
        </CardStat>

        <div className="flex flex-col items-center gap-1 text-fg-muted">
          {days !== null ? (
            <DaysPill>{t('positions.daysShort', { days })}</DaysPill>
          ) : (
            <span className="text-[11px] tabular-nums text-fg-muted">--</span>
          )}
          <ArrowRight className="h-[15px] w-[15px]" />
        </div>

        <CardStat label={t('positions.exit')} align="right">
          <StatValue>
            {mask(formatPriceCompact(position.avgExitPrice))}
          </StatValue>
          <StatSub>
            {position.lastTransactionDate
              ? formatDate(new Date(position.lastTransactionDate), tz)
              : '--'}
          </StatSub>
        </CardStat>
      </div>

      {/* Two returns + per-card actions */}
      <div className="flex items-center justify-between gap-3 border-t border-border pt-[11px]">
        <div className="flex items-center gap-6">
          <CardStat label={t('positions.return')}>{renderReturnPct()}</CardStat>
          <CardStat label={t('positions.returnR')}>{renderReturnR()}</CardStat>
        </div>
        <CardActions onAddTransaction={onAddTransaction} onDelete={onDelete} />
      </div>
    </Card>
  );

  // ── Cell renderers ─────────────────────────────────────────────────────────

  // Return %: realisedPnl ÷ cost basis. Muted "--" when the lifetime aggregates
  // are missing (never a fabricated 0).
  function renderReturnPct() {
    const frac = closedReturnPercentFraction(position);
    if (frac === null) {
      return <ReturnValue muted>--</ReturnValue>;
    }
    return (
      <ReturnValue tone={frac.gte(0) ? 'up' : 'down'}>
        {formatPercent(frac.times(100), { showPositiveSign: true })}
      </ReturnValue>
    );
  }

  // Return (R): realisedPnl(→base) ÷ 1R size. Muted "--" when FX or R missing.
  function renderReturnR() {
    const r = closedReturnR(position, baseCurrency, fxRates, rValue);
    if (r === null) {
      return <ReturnValue muted>--</ReturnValue>;
    }
    return (
      <ReturnValue tone={r.gte(0) ? 'up' : 'down'}>
        {formatReturnR(r)}
      </ReturnValue>
    );
  }
});

function ReturnValue({
  tone,
  muted,
  children,
}: {
  tone?: 'up' | 'down';
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'text-[13.5px] font-semibold leading-tight tabular-nums',
        muted && 'text-fg-muted',
        tone === 'up' && 'fg-price-up',
        tone === 'down' && 'fg-price-down',
      )}
    >
      {children}
    </span>
  );
}
