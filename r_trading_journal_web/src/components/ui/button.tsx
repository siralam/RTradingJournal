import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './utils';

/**
 * Button. Applies `.ds-btn` plus a variant/size modifier from globals.css.
 *
 * Variant map
 * -----------
 * DS canonical names: primary | destructive | priceUp | priceDown | dividends | ghost | quiet | icon
 *   - primary      filled (brand blue)
 *   - destructive  filled (red — delete / dangerous)
 *   - priceUp      filled (price-direction-aware green — BUY)  [Phase 6]
 *   - priceDown    filled (price-direction-aware red — SELL)   [Phase 6]
 *   - dividends    filled (purple — DIVIDEND, semantic alias of accent) [Phase 6]
 *   - ghost        outlined, hover surface-sunken
 *   - quiet        no border / no bg, hover surface-sunken
 *   - icon         square, neutral icon button
 *
 * Legacy names kept compiling so existing call sites don't break:
 *   default     → primary
 *   outline     → ghost     (both bordered)
 *   secondary   → ghost     (both bordered + neutral)
 *   ghost       → quiet     (legacy "ghost" = no border = DS quiet)
 *   link        → quiet     (no underline yet — TODO when first caller cares)
 *
 * TODO(post-Phase-7): sweep call sites onto DS canonical names and remove
 * the legacy aliases. ~63 call sites today (grep -rn 'variant="ghost"'
 * etc.). Each rename is mechanical.
 */
const buttonVariants = cva('ds-btn', {
  variants: {
    variant: {
      primary: 'ds-btn--primary',
      destructive: 'ds-btn--destructive',
      priceUp: 'ds-btn--price-up',
      priceDown: 'ds-btn--price-down',
      dividends: 'ds-btn--dividends',
      ghost: 'ds-btn--quiet',
      quiet: 'ds-btn--quiet',
      // Legacy aliases — see TODO above.
      default: 'ds-btn--primary',
      outline: 'ds-btn--ghost',
      secondary: 'ds-btn--ghost',
      link: 'ds-btn--quiet',
    },
    size: {
      default: '',
      sm: 'ds-btn--sm',
      icon: 'ds-btn--icon',
    },
  },
  defaultVariants: {
    variant: 'primary',
    size: 'default',
  },
});

function Button({
  className,
  variant,
  size,
  asChild = false,
  ref,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : 'button';
  // The icon size carries its own background / color / border (square
  // neutral chrome). Combining it with primary/destructive/etc. would
  // emit two conflicting classes that only resolve through CSS source
  // order. Pass `variant: null` so cva skips the variant entirely AND
  // bypasses defaultVariants — output becomes `ds-btn ds-btn--icon`.
  const variantArg = size === 'icon' ? null : variant;
  return (
    <Comp
      data-slot="button"
      className={cn(
        buttonVariants({ variant: variantArg, size, className }),
      )}
      ref={ref}
      {...props}
    />
  );
}

export { Button, buttonVariants };
