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
          ? 'bg-foreground text-background border-foreground'
          : 'bg-white text-muted-foreground border-border hover:border-foreground/30',
        className,
      )}
    >
      {label}
      {count !== undefined && (
        <span
          className={cn(
            'text-[10.5px] font-semibold px-1.5 min-w-[18px] text-center rounded-full',
            active
              ? 'bg-white/20 text-white'
              : 'bg-black/[0.06] text-foreground',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}
