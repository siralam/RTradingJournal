import type { ReactNode, HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';
import { FitText } from './FitText';

export type StatTone = 'pos' | 'neg';

export interface StatCardProps {
  /** Uppercase card label (top-left). */
  label: string;
  /** Optional top-right corner control (e.g. a micro Segmented toggle). */
  control?: ReactNode;
  /** Formatted headline value (display string(s), already localised). */
  value: ReactNode;
  /** Headline colour: undefined = neutral, pos/neg = price-direction. */
  tone?: StatTone;
  /** Optional currency-code suffix rendered after the value. */
  currency?: string;
  /** Sub-line content — compose with <StatCardSub>. */
  children?: ReactNode;
}

/**
 * Dashboard KPI stat tile. See Dashboard.html `.db-stat`: label row with an
 * optional corner control, a large tabular-nums value (auto-shrunk via
 * FitText so very large balances never clip) with an optional currency
 * suffix, then a sub-line slot.
 */
export function StatCard({
  label,
  control,
  value,
  tone,
  currency,
  children,
}: StatCardProps) {
  return (
    <div className="ds-stat">
      <div className="ds-stat-top">
        <span className="ds-stat-label">{label}</span>
        {control ?? null}
      </div>
      <FitText
        className={cn(
          'ds-stat-value',
          tone === 'pos' && 'ds-stat-value--pos',
          tone === 'neg' && 'ds-stat-value--neg',
        )}
      >
        {value}
        {currency ? <span className="ds-stat-ccy">{currency}</span> : null}
      </FitText>
      {children}
    </div>
  );
}

/**
 * Stat-card sub-line (`.ds-stat-sub`): 12px muted row under the value.
 * Emphasise inline values with `.ds-stat-sub-strong`; let a long caption
 * truncate with `.ds-stat-sub-ellipsis`.
 */
export function StatCardSub({
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('ds-stat-sub', className)} {...rest} />;
}
