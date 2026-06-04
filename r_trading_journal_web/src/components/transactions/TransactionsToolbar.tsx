import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { Input } from '../ds-primitives/input';
import { Segmented, DateRangeFilter, type DateRangeValue } from '../ds';
import type { TransactionFilter } from '../../utils/api';

interface TransactionsToolbarProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  /** Flush the debounced search immediately (Enter / mobile "search" key). */
  onSearchEnter: () => void;
  onClearSearch: () => void;
  filter: TransactionFilter;
  onFilterChange: (filter: TransactionFilter) => void;
  range: DateRangeValue;
  onRangeChange: (range: DateRangeValue) => void;
}

/**
 * Transactions list toolbar: search · type filter (segmented, colour-dotted) ·
 * date-range filter. Mirrors the Closed Positions toolbar so the two list pages
 * feel like one product. The type segment is desktop-only (mobile gets its own
 * treatment in the mobile pass); search + date range stay on every viewport.
 */
export function TransactionsToolbar({
  searchInput,
  onSearchInputChange,
  onSearchEnter,
  onClearSearch,
  filter,
  onFilterChange,
  range,
  onRangeChange,
}: TransactionsToolbarProps) {
  const { t } = useTranslation();

  const typeOptions = [
    { value: 'all' as const, label: t('common.all') },
    {
      value: 'buy' as const,
      label: t('transactions.buy'),
      dotColor: 'var(--color-success)',
    },
    {
      value: 'sell' as const,
      label: t('transactions.sell'),
      dotColor: 'var(--color-destructive)',
    },
    {
      value: 'dividend' as const,
      label: t('transactions.dividend'),
      dotColor: 'var(--color-accent)',
    },
    {
      value: 'others' as const,
      label: t('transactions.others'),
      dotColor: 'var(--color-fg-muted)',
    },
  ];

  return (
    // Mobile: stack search → type segment → date range, each full-width.
    // Desktop (md+): one wrapping row with the date range pushed to the right.
    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
      <div className="relative min-w-[220px] flex-1">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
        <Input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          placeholder={t('transactions.searchPlaceholder')}
          value={searchInput}
          onChange={(e) => onSearchInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
              onSearchEnter();
            }
          }}
          className="pl-10 pr-10"
        />
        {searchInput && (
          <button
            type="button"
            onClick={onClearSearch}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-muted hover:text-fg"
            aria-label={t('common.clear')}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <Segmented<TransactionFilter>
        className="ds-segmented--fill"
        value={filter}
        onChange={onFilterChange}
        options={typeOptions}
        aria-label={t('transactions.filterByType')}
      />

      <DateRangeFilter
        className="ds-daterange--fill md:ml-auto"
        value={range}
        onChange={onRangeChange}
        presets={[
          { value: 'all', label: t('positions.rangeAll') },
          { value: 'ytd', label: t('positions.rangeYtd') },
          { value: '7d', label: t('positions.range7d') },
          { value: '30d', label: t('positions.range30d') },
          { value: '1y', label: t('positions.range1y') },
        ]}
        labels={{
          custom: t('positions.rangeCustom'),
          customTitle: t('positions.rangeCustomTitle'),
          fromPlaceholder: t('common.startDate'),
          toPlaceholder: t('common.endDate'),
          clear: t('common.clear'),
          apply: t('common.apply'),
        }}
      />
    </div>
  );
}
