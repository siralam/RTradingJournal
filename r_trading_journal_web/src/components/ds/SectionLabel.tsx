import type { HTMLAttributes } from 'react';
import { cn } from '@/components/ds-primitives/utils';

/**
 * Overline-style label used to head form sections / dialog regions.
 * See DesignSystem.html — `.section-label` / `.t-overline` patterns.
 */
export function SectionLabel({
  className,
  ...rest
}: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('ds-section-label', className)} {...rest} />;
}
