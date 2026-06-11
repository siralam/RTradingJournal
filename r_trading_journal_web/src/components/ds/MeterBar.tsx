import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';

export interface MeterBarProps extends HTMLAttributes<HTMLSpanElement> {
  /**
   * Fill as a fraction of the track (0..1). Values outside the range are
   * clamped — a negative exposure renders as an empty track (the 3px
   * min-width sliver), never a reversed bar.
   */
  fraction: number;
  /** Fill color (any CSS color). Defaults to the primary token. */
  color?: string;
}

/**
 * Horizontal meter bar — pill track with a colored fill. See Dashboard.html
 * `.db-tag-track` / `.db-tag-fill`. Purely decorative: the quantified value
 * is expected as adjacent text, so the bar is hidden from the a11y tree.
 */
export function MeterBar({
  fraction,
  color,
  className,
  style,
  ...rest
}: MeterBarProps) {
  const clamped = Math.min(1, Math.max(0, fraction));
  return (
    <span className={cn('ds-meter', className)} aria-hidden {...rest}>
      <span
        className="ds-meter-fill"
        style={{
          ...(style ?? {}),
          width: `${(clamped * 100).toFixed(1)}%`,
          ...(color ? { background: color } : {}),
        }}
      />
    </span>
  );
}
