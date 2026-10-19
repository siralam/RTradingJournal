import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';

export type PillVariant =
  | 'neutral'
  | 'asset'
  | 'currency'
  | 'success'
  | 'destructive'
  | 'warning'
  | 'accent'
  | 'info';

export interface PillProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: PillVariant;
}

const VARIANT_CLASS: Record<PillVariant, string> = {
  neutral: '',
  asset: 'ds-pill--asset',
  currency: 'ds-pill--currency',
  success: 'ds-pill--success',
  destructive: 'ds-pill--destructive',
  warning: 'ds-pill--warning',
  accent: 'ds-pill--accent',
  info: 'ds-pill--info',
};

/**
 * Small status / category badge. See DesignSystem.html `pill` section.
 * Use sparingly — meant for tickers ("STOCK"), currency codes ("USD"),
 * and transaction-type chips ("BUY"/"SELL").
 */
export function Pill({ variant = 'neutral', className, ...rest }: PillProps) {
  return (
    <span
      className={cn('ds-pill', VARIANT_CLASS[variant], className)}
      {...rest}
    />
  );
}
