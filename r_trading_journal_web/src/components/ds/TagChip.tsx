import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  MouseEventHandler,
  ReactNode,
} from 'react';
import { cn } from '@/components/ds-primitives/utils';
import { resolveTagHue } from './tag-hue';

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
 * Tag chip with data-driven hue. See DesignSystem.html `tag` section.
 * The chip sets `--tag-hue` inline; tokens.css derives the fill/text
 * lightness from a single OKLCH formula so dark/light theming "just works".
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
  const hue = resolveTagHue(color, label);
  const chipClass = cn(
    'ds-tag',
    variant === 'solid' && 'ds-tag--solid',
    onClick && 'ds-tag--interactive',
    className,
  );
  const chipStyle = {
    ...(style ?? {}),
    ['--tag-hue' as string]: String(hue),
  };
  const leadingNode =
    leading ?? (showDot ? <span className="ds-tag-dot" aria-hidden /> : null);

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
