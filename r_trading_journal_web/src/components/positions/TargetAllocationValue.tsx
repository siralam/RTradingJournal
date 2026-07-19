import { Crosshair } from 'lucide-react';
import { Decimal, formatDecimal } from '../../utils/decimal';
import { keepVisible } from '../../utils/masking';
import { cn } from '../ds-primitives/utils';

const fmtPercent = (v: Decimal) =>
  `${keepVisible(formatDecimal(v, { minDp: 2, maxDp: 2, grouping: false }))}%`;

/**
 * Combined target-allocation tracker value — the live % of NAV held by the open
 * positions that HAVE a target (left), against the sum of those positions'
 * targets (right, marked with the same crosshair icon the table / card use for a
 * target). The icon is sized in `em` so it scales with whatever font-size the
 * caller sets via `className`.
 *
 * This is the SINGLE place the two numbers' decimals, the separator, and the
 * target icon live, so the desktop snapshot stat and the mobile summary chip
 * never drift. Each caller owns its own label and container — this component
 * only renders the value.
 */
export function TargetAllocationValue({
  current,
  target,
  className,
}: {
  /**
   * Live combined %NAV — `null` when a live-price gap makes the NAV
   * denominator unknowable (rendered as a gap, never a partial sum).
   */
  current: Decimal | null;
  target: Decimal;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums',
        className,
      )}
    >
      <span>{current !== null ? fmtPercent(current) : '--'}</span>
      <span className="font-normal text-fg-muted/50">/</span>
      <span className="inline-flex items-center gap-1 text-fg-muted">
        <Crosshair className="h-[0.7em] w-[0.7em] opacity-70" />
        {fmtPercent(target)}
      </span>
    </span>
  );
}
