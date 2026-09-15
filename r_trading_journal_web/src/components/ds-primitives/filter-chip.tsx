import { cn } from './utils';

interface FilterChipProps {
  label: string;
  count?: number;
  active?: boolean;
  onClick?: () => void;
  className?: string;
}

export function FilterChip({
  label,
  count,
  active = false,
  onClick,
  className,
}: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all',
        active
          ? 'bg-fg text-fg-inverted border-fg'
          : 'bg-surface text-fg-muted border-border hover:border-fg/30',
        className,
      )}
    >
      {label}
      {count !== undefined && (
        <span
          className={cn(
            'text-[10.5px] font-semibold px-1.5 min-w-[18px] text-center rounded-full',
            active
              ? 'bg-fg-inverted/20 text-fg-inverted'
              : 'bg-fg/[0.06] text-fg',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
