import { useTranslation } from 'react-i18next';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { Decimal } from '../../utils/decimal';
import { formatCurrency } from '../../utils/calculations';
import { cn } from '../ds-primitives/utils';

interface OpenPositionsSnapshotProps {
  /** Total market value of open holdings in base currency (server-computed). */
  marketExposure: Decimal | null;
  /** Summed unrealised P&L in base currency. Null when FX is unavailable. */
  unrealizedPnl: Decimal | null;
  openCount: number;
  winners: number;
  losers: number;
  baseCurrency: string;
}

/**
 * Whole-portfolio snapshot bar above the open-positions table. The figures
 * always cover ALL open positions — they intentionally ignore the search / tag
 * filter below them (a portfolio summary, not a summary of the current view).
 * Missing values render a muted "--", never a fabricated 0.
 */
export function OpenPositionsSnapshot({
  marketExposure,
  unrealizedPnl,
  openCount,
  winners,
  losers,
  baseCurrency,
}: OpenPositionsSnapshotProps) {
  const { t } = useTranslation();

  return (
    <div className="flex items-stretch gap-5 overflow-x-auto rounded-xl border border-border bg-surface px-5 py-3.5">
      <Stat label={t('positions.snapshotMarketValue')}>
        <span className="tabular-nums text-lg font-semibold">
          {marketExposure !== null
            ? formatCurrency(marketExposure, baseCurrency, {
                minDp: 0,
                maxDp: 0,
              })
            : '--'}
        </span>
      </Stat>

      <Divider />

      <Stat label={t('positions.snapshotUnrealizedPnl')}>
        <span
          className={cn(
            'tabular-nums text-lg font-semibold',
            unrealizedPnl !== null &&
              (unrealizedPnl.gte(0) ? 'fg-price-up' : 'fg-price-down'),
          )}
        >
          {unrealizedPnl !== null
            ? formatCurrency(unrealizedPnl, baseCurrency, {
                minDp: 0,
                maxDp: 0,
                showPositiveSign: true,
              })
            : '--'}
        </span>
      </Stat>

      <Divider />

      <Stat label={t('positions.snapshotOpenPositions')}>
        <span className="flex items-baseline gap-2">
          <span className="tabular-nums text-lg font-semibold">
            {openCount}
          </span>
          <span className="flex items-center gap-1.5 text-xs">
            <span className="fg-price-up inline-flex items-center gap-0.5 tabular-nums">
              <TrendingUp className="h-3 w-3" />
              {winners}
            </span>
            <span className="text-fg-muted/40">·</span>
            <span className="fg-price-down inline-flex items-center gap-0.5 tabular-nums">
              <TrendingDown className="h-3 w-3" />
              {losers}
            </span>
          </span>
        </span>
      </Stat>
    </div>
  );
}

function Stat({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-0.5">
      <span className="t-caption fg-muted">{label}</span>
      {children}
    </div>
  );
}

function Divider() {
  return <div className="w-px shrink-0 self-stretch bg-border" />;
}
