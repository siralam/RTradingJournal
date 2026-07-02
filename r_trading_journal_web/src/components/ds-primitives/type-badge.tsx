import { cn } from './utils';

export type TypeBadgeVariant =
  | 'BUY'
  | 'SELL'
  | 'DIVIDEND'
  | 'OTHERS'
  | 'STOCK'
  | 'CRYPTO'
  | 'CUSTOM';

const STYLES: Record<TypeBadgeVariant, string> = {
  BUY: 'bg-green-50 text-green-700',
  SELL: 'bg-red-50 text-red-700',
  DIVIDEND: 'bg-purple-50 text-purple-700',
  OTHERS: 'bg-gray-100 text-gray-600',
  STOCK: 'bg-indigo-50 text-indigo-700',
  CRYPTO: 'bg-amber-50 text-amber-700',
  CUSTOM: 'bg-teal-50 text-teal-700',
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
