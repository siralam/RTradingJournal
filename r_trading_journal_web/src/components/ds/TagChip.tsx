import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  MouseEventHandler,
  ReactNode,
} from 'react';
import { cn } from '@/components/ds-primitives/utils';
import { resolveTagColors } from './tag-hue';

interface BaseProps {
  /** Label rendered inside the chip. */
  label: string;
  /** Tag color (hex/rgb). If absent, hue is hashed from the label. */
  color?: string | null;
  /** Visual variant: soft (default) or solid (filled). */
  variant?: 'soft' | 'solid';
  /** Show the leading color dot. Defaults to true. Ignored if `leading` is set. */
  showDot?: boolean;
  /** Optional custom leading element (e.g. a Check icon). Replaces the dot. */
  leading?: ReactNode;
}

export type TagChipProps = BaseProps &
  (
    | ({ onClick: MouseEventHandler<HTMLButtonElement> } & Omit<
        ButtonHTMLAttributes<HTMLButtonElement>,
        keyof BaseProps | 'onClick'
      >)
    | ({ onClick?: undefined } & Omit<
        HTMLAttributes<HTMLSpanElement>,
        keyof BaseProps | 'onClick'
      >)
  );

/**
 * Tag chip — renders the stored RGB exactly.
 *   soft  → transparent body, border + dot in the tag's color.
 *   solid → filled with the tag's color, no dot/border, auto-contrasted text.
 *
 * Sets `--tag-color` (fill) and `--tag-contrast-fg` (text-on-solid) inline.
 *
 * Renders a real `<button>` when an `onClick` handler is supplied (so
 * Space/Enter activation + focus styles come from the browser); otherwise
 * a plain `<span>`.
 */
export function TagChip(props: TagChipProps) {
  const {
    label,
    color,
    variant = 'soft',
    showDot = true,
    leading,
    className,
    style,
    onClick,
    ...rest
  } = props;
  const { fill, contrastFg } = resolveTagColors(color, label);
  const isSolid = variant === 'solid';
  const chipClass = cn(
    'ds-tag',
    isSolid && 'ds-tag--solid',
    onClick && 'ds-tag--interactive',
    className,
  );
  const chipStyle = {
    ...(style ?? {}),
    ['--tag-color' as string]: fill,
    ['--tag-contrast-fg' as string]: contrastFg,
  };
  // Solid variant intentionally hides the dot per design spec.
  const leadingNode = isSolid
    ? (leading ?? null)
    : (leading ??
      (showDot ? <span className="ds-tag-dot" aria-hidden /> : null));

  if (onClick) {
    return (
      <button
        type="button"
        className={chipClass}
        style={chipStyle}
        onClick={onClick as MouseEventHandler<HTMLButtonElement>}
        {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}
      >
        {leadingNode}
        {label}
      </button>
    );
  }
  return (
    <span
      className={chipClass}
      style={chipStyle}
      {...(rest as HTMLAttributes<HTMLSpanElement>)}
    >
      {leadingNode}
      {label}
    </span>
  );
}
