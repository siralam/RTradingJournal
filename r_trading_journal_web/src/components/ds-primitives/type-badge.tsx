import { cn } from './utils';

export type TypeBadgeVariant =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'OTHERS'
  | 'STOCK'
  | 'CRYPTO'
  | 'CUSTOM';

// Semantic tokens only, so the badges follow the theme. The roles match the
// `.ds-pill--*` modifiers and the BUY/SELL buttons (price direction).
// CUSTOM has no teal token in the design system, so it uses the info role.
const STYLES: Record<TypeBadgeVariant, string> = {
  BUY: 'bg-price-up-soft text-price-up',
  SELL: 'bg-price-down-soft text-price-down',
  DIVIDEND: 'bg-dividends-soft text-dividends',
  OTHERS: 'bg-neutral-accent-soft text-neutral-accent',
  STOCK: 'bg-[var(--color-secondary-soft)] text-[var(--color-secondary)]',
  CRYPTO: 'bg-warning-soft text-warning',
  CUSTOM: 'bg-info-soft text-info',
};

interface TypeBadgeProps {
  variant: TypeBadgeVariant;
  label?: string;
  className?: string;
}

export function TypeBadge({ variant, label, className }: TypeBadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-semibold tracking-wide',
        STYLES[variant],
        className,
      )}
    >
      {label ?? variant}
    </span>
  );
}
