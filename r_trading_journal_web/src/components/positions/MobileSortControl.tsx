import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '../ds-primitives/popover';
import { cn } from '../ds-primitives/utils';

export interface MobileSortOption<T extends string> {
  value: T;
  label: string;
}

interface MobileSortControlProps<T extends string> {
  options: MobileSortOption<T>[];
  /** Currently active sort key. */
  value: T;
  dir: 'asc' | 'desc';
  /**
   * Toggle handler shared with the desktop column headers: selecting a new key
   * starts it descending; selecting the active key flips its direction.
   */
  onSelect: (value: T) => void;
  'aria-label'?: string;
}

/**
 * Compact sort control for the card lists, which have no column headers. The
 * trigger shows the active field + its direction; the popover lists every
 * sortable field, and any selection closes the menu. Visibility is the
 * consumer's concern — the Positions screen wraps it in `md:hidden` and sorts
 * via the table headers on desktop instead.
 */
export function MobileSortControl<T extends string>({
  options,
  value,
  dir,
  onSelect,
  'aria-label': ariaLabel,
}: MobileSortControlProps<T>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const active = options.find((o) => o.value === value);

  const triggerClass =
    'inline-flex h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-surface px-3 text-[12.5px] font-semibold text-fg transition-colors hover:border-border-strong';
  const triggerInner = (
    <>
      <span>{active ? active.label : t('positions.sortBy')}</span>
      <span className="inline-flex text-primary">
        {dir === 'asc' ? (
          <ArrowUp className="h-3 w-3" />
        ) : (
          <ArrowDown className="h-3 w-3" />
        )}
      </span>
    </>
  );

  // With a single sortable field there is nothing to choose — skip the popup and
  // make the control a direct toggle: tapping it applies the only option, which
  // flips its direction (it is always the active field).
  if (options.length === 1) {
    return (
      <button
        type="button"
        aria-label={ariaLabel ?? t('positions.sortBy')}
        className={triggerClass}
        onClick={() => onSelect(options[0].value)}
      >
        {triggerInner}
      </button>
    );
  }

  // Every option changes the applied sort — a new field starts descending, and
  // re-tapping the active field flips its direction — so any selection dismisses
  // the menu (this is the "close on data change" rule: there is no no-op tap).
  const handleSelect = (next: T) => {
    onSelect(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel ?? t('positions.sortBy')}
          className={triggerClass}
        >
          {triggerInner}
        </button>
      </PopoverTrigger>
      {/* Width grows to fit the longest row (right-aligned to the trigger) so
          longer field names never wrap. */}
      <PopoverContent align="end" className="w-max min-w-[200px] p-1.5">
        <div className="px-2 pb-1 pt-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-fg-muted">
          {t('positions.sortBy')}
        </div>
        {options.map((opt) => {
          const isActive = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => handleSelect(opt.value)}
              className={cn(
                'flex w-full items-center justify-between gap-6 whitespace-nowrap rounded-md px-2.5 py-2 text-left text-[13.5px] font-medium text-fg transition-colors hover:bg-surface-sunken',
                isActive && 'bg-primary-soft font-semibold text-primary',
              )}
            >
              <span>{opt.label}</span>
              {isActive && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums text-primary">
                  {dir === 'asc' ? (
                    <ArrowUp className="h-3 w-3" />
                  ) : (
                    <ArrowDown className="h-3 w-3" />
                  )}
                  {dir === 'asc'
                    ? t('positions.sortAsc')
                    : t('positions.sortDesc')}
                </span>
              )}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
