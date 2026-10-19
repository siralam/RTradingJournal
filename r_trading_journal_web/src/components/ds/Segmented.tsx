import { cn } from '@/components/ds-primitives/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Optional count badge (e.g. the Open tab's position count). */
  count?: number;
  /** Optional leading status dot colour (e.g. the transaction-type filter). */
  dotColor?: string;
}

interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /** Tighter buttons for a dense preset picker (e.g. the date-range window). */
  compact?: boolean;
  /** Tiny borderless in-card variant (e.g. a stat card's XIRR/TWRR pick). */
  micro?: boolean;
  'aria-label'?: string;
}

/**
 * Segmented control — sunken track with a light active chip. See
 * DesignSystem.html `#segmented`. Used for the Open / Closed sub-tabs and any
 * preset-window picker.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  compact = false,
  micro = false,
  'aria-label': ariaLabel,
}: SegmentedProps<T>) {
  return (
    <div
      className={cn(
        'ds-segmented',
        compact && 'ds-segmented--compact',
        micro && 'ds-segmented--micro',
        className,
      )}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={selected}
            className="ds-segmented-btn"
            onClick={() => onChange(opt.value)}
          >
            {opt.dotColor && (
              <span
                className="ds-segmented-dot"
                style={{ background: opt.dotColor }}
              />
            )}
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className="ds-segmented-count">{opt.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
