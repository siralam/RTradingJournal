import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';
import type { StatTone } from './StatCard';

export interface DeltaPillProps extends HTMLAttributes<HTMLSpanElement> {
  /** undefined = neutral (grey) — e.g. a zero delta or an unavailable one. */
  tone?: StatTone;
}

/**
 * Soft-background signed-percent pill for a stat card's sub-line. See
 * Dashboard.html `.db-delta`. The caller supplies the formatted text (or
 * `--` for an unavailable value) and the tone; a data gap is neutral —
 * never dressed up as a real flat result.
 */
export function DeltaPill({ tone, className, ...rest }: DeltaPillProps) {
  return (
    <span
      className={cn(
        'ds-delta',
        tone === 'pos' && 'ds-delta--pos',
        tone === 'neg' && 'ds-delta--neg',
        className,
      )}
      {...rest}
    />
  );
}
