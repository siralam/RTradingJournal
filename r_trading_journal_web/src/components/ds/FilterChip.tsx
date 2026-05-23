import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';
import { resolveTagHue } from './tag-hue';

export interface FilterChipProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  label: string;
  active?: boolean;
  /** Optional color — drives the dot + active fill hue. */
  color?: string | null;
  showDot?: boolean;
}

/**
 * Toggleable chip used in filter rows (e.g. dashboard tag filter).
 * See DesignSystem.html — `.chip` / `.filter-chip` patterns.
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
  const hue = resolveTagHue(color, label);
  return (
    <button
      type="button"
      data-active={active ? 'true' : 'false'}
      aria-pressed={!!active}
      className={cn('ds-filter-chip', className)}
      style={{ ...(style ?? {}), ['--tag-hue' as string]: String(hue) }}
      {...rest}
    >
      {showDot ? <span className="ds-tag-dot" aria-hidden /> : null}
      {label}
    </button>
  );
}
