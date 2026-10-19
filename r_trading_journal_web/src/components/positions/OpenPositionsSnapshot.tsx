import { useTranslation } from 'react-i18next';
import { Decimal } from '../../utils/decimal';
import { formatCurrency } from '../../utils/calculations';
import { useMasking } from '../../masking-context';
import { Card } from '../ds';
import { cn } from '../ds-primitives/utils';
import { TargetAllocationValue } from './TargetAllocationValue';

interface OpenPositionsSnapshotProps {
  /** Total market value of open holdings in base currency (server-computed). */
  marketExposure: Decimal | null;
  /** Summed total P&L in base currency. Null when FX is unavailable. */
  totalPnl: Decimal | null;
  /** Summed unrealised P&L in base currency. Null when FX is unavailable. */
  unrealisedPnl: Decimal | null;
  openCount: number;
  winners: number;
  losers: number;
  baseCurrency: string;
  /**
   * Combined target tracker over the open positions that HAVE a target:
   * `current` = their live %NAV summed, `target` = their target %NAV summed.
   * `null` when no open position has a target — the stat is then omitted
   * entirely rather than shown as a fabricated 0 / 0.
   */
  targetAllocation: { current: Decimal | null; target: Decimal } | null;
}

/**
 * Whole-portfolio snapshot bar above the open-positions table — one inset card
 * surface with stat columns separated by hairline dividers. Figures ALWAYS
 * cover every open position; they intentionally ignore the search / tag filter
 * below them. Money renders with the currency symbol (e.g. HK$1,956,432);
 * missing values render a muted "--", never a fabricated 0.
 */
export function OpenPositionsSnapshot({
  marketExposure,
  totalPnl,
  unrealisedPnl,
  openCount,
  winners,
  losers,
  baseCurrency,
  targetAllocation,
}: OpenPositionsSnapshotProps) {
  const { t } = useTranslation();
  const { mask } = useMasking();

  return (
    <Card flush className="flex items-stretch overflow-x-auto">
      <Stat label={t('positions.snapshotMarketValue')}>
        <Value>
          {marketExposure !== null
            ? mask(
                formatCurrency(marketExposure, baseCurrency, {
                  minDp: 0,
                  maxDp: 0,
                }),
              )
            : '--'}
        </Value>
      </Stat>

      <Divider />

      <Stat label={t('positions.totalPnl')}>
        <Value
          tone={totalPnl === null ? undefined : totalPnl.gte(0) ? 'up' : 'down'}
        >
          {totalPnl !== null
            ? mask(
                formatCurrency(totalPnl, baseCurrency, {
                  minDp: 0,
                  maxDp: 0,
                  showPositiveSign: true,
                }),
              )
            : '--'}
        </Value>
      </Stat>

      <Divider />

      <Stat label={t('positions.unrealizedPnl')}>
        <Value
          tone={
            unrealisedPnl === null
              ? undefined
              : unrealisedPnl.gte(0)
                ? 'up'
                : 'down'
          }
        >
          {unrealisedPnl !== null
            ? mask(
                formatCurrency(unrealisedPnl, baseCurrency, {
                  minDp: 0,
                  maxDp: 0,
                  showPositiveSign: true,
                }),
              )
            : '--'}
        </Value>
      </Stat>

      <Divider />

      <Stat label={t('positions.snapshotOpenPositions')}>
        <span className="flex items-baseline gap-2">
          <span className="text-[19px] font-semibold tracking-[-0.012em] tabular-nums">
            {openCount}
          </span>
          <span className="text-[11.5px] font-medium tabular-nums">
            <span className="fg-price-up">▲ {winners}</span>
            <span className="mx-1 text-fg-muted/40">·</span>
            <span className="fg-price-down">▼ {losers}</span>
          </span>
        </span>
      </Stat>

      {/* Combined target tracker, pushed to the snapshot's remaining right-hand
          space (the divider carries the `ml-auto`). Only when at least one open
          position has a target set — otherwise omitted, never a 0 / 0. */}
      {targetAllocation !== null && (
        <>
          <Divider className="ml-auto" />
          <Stat label={t('positions.targetNav')}>
            <TargetAllocationValue
              current={targetAllocation.current}
              target={targetAllocation.target}
              className="text-[19px] font-semibold tracking-[-0.012em]"
            />
          </Stat>
        </>
      )}
    </Card>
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
    <div className="flex shrink-0 flex-col gap-1 px-[22px] py-3.5">
      <span className="text-[11px] font-medium text-fg-muted">{label}</span>
      {children}
    </div>
  );
}

function Value({
  tone,
  children,
}: {
  tone?: 'up' | 'down';
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'whitespace-nowrap text-[19px] font-semibold tracking-[-0.012em] tabular-nums',
        tone === 'up' && 'fg-price-up',
        tone === 'down' && 'fg-price-down',
      )}
    >
      {children}
    </span>
  );
}

function Divider({ className }: { className?: string }) {
  return (
    <div className={cn('w-px shrink-0 self-stretch bg-border', className)} />
  );
}
