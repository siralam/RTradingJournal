import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'raised' | 'dialog';
  /** Remove the default 16px padding so a child can fill the surface. */
  flush?: boolean;
}

/**
 * Card surface. See DesignSystem.html `.card` / `.card-raised` /
 * `.card-dialog`. Use `flush` when the contents already handle padding
 * (e.g. a table that should run edge-to-edge).
 */
export function Card({
  variant = 'default',
  flush,
  className,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'ds-card',
        variant === 'raised' && 'ds-card--raised',
        variant === 'dialog' && 'ds-card--dialog',
        flush && 'ds-card--flush',
        className,
      )}
      {...rest}
    />
  );
}
