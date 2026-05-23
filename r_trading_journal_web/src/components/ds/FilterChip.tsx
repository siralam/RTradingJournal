import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';
import { resolveTagColors } from './tag-hue';

export interface FilterChipProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  label: string;
  active?: boolean;
  /** Optional color — exact RGB used for the dot + active fill. */
  color?: string | null;
  showDot?: boolean;
}

/**
 * Toggleable chip used in filter rows (e.g. dashboard tag filter).
 * Inactive → dot in the tag's color. Active → solid fill in the tag's color,
 * auto-contrasted text, no dot. Mirrors `TagChip`.
 */
export function FilterChip({
  label,
  active,
  color,
  showDot = true,
  className,
  style,
  ...rest
}: FilterChipProps) {
  const { fill, contrastFg } = resolveTagColors(color, label);
  return (
    <button
      type="button"
      data-active={active ? 'true' : 'false'}
      aria-pressed={!!active}
      className={cn('ds-filter-chip', className)}
      style={{
        ...(style ?? {}),
        ['--tag-color' as string]: fill,
        ['--tag-contrast-fg' as string]: contrastFg,
      }}
      {...rest}
    >
      {!active && showDot ? <span className="ds-tag-dot" aria-hidden /> : null}
      {label}
    </button>
  );
}
