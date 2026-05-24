import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './utils';

/**
 * Button. Applies `.ds-btn` plus a variant/size modifier from globals.css.
 *
 * DS canonical names: primary | destructive | priceUp | priceDown | dividends | neutral | ghost | quiet | icon
 *   - primary      filled (brand blue)
 *   - destructive  filled (red — delete / dangerous)
 *   - priceUp      filled (price-direction-aware green — BUY)
 *   - priceDown    filled (price-direction-aware red — SELL)
 *   - dividends    filled (purple — DIVIDEND, semantic alias of accent)
 *   - neutral      filled (neutral grey — typeless submit, e.g. OTHERS txn)
 *   - ghost        outlined, hover surface-sunken
 *   - quiet        no border / no bg, hover surface-sunken
 *   - icon         square, neutral icon button
 */
const buttonVariants = cva('ds-btn', {
  variants: {
    variant: {
      primary: 'ds-btn--primary',
      destructive: 'ds-btn--destructive',
      priceUp: 'ds-btn--price-up',
      priceDown: 'ds-btn--price-down',
      dividends: 'ds-btn--dividends',
      neutral: 'ds-btn--neutral',
      ghost: 'ds-btn--ghost',
      quiet: 'ds-btn--quiet',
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
