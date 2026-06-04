import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { Input } from '../ds-primitives/input';
import { Segmented, DateRangeFilter, type DateRangeValue } from '../ds';
import type { CashflowFilter } from '../../utils/api';

interface CashflowsToolbarProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  /** Flush the debounced search immediately (Enter / mobile "search" key). */
  onSearchEnter: () => void;
  onClearSearch: () => void;
  filter: CashflowFilter;
  onFilterChange: (filter: CashflowFilter) => void;
  range: DateRangeValue;
  onRangeChange: (range: DateRangeValue) => void;
}

/**
 * Cashflows list toolbar: search · type filter (segmented, colour-dotted) ·
 * date-range filter. Mirrors the Transactions toolbar so the list pages feel
 * like one product. Colour follows money direction (deposit/profit = green,
 * withdrawal/cost = red).
 */
export function CashflowsToolbar({
  searchInput,
  onSearchInputChange,
  onSearchEnter,
  onClearSearch,
  filter,
  onFilterChange,
  range,
  onRangeChange,
}: CashflowsToolbarProps) {
  const { t } = useTranslation();

  const typeOptions = [
    { value: 'all' as const, label: t('common.all') },
    {
      value: 'deposit' as const,
      label: t('cashflows.typeDeposit'),
      dotColor: 'var(--color-success)',
    },
    {
      value: 'withdrawal' as const,
      label: t('cashflows.typeWithdrawal'),
      dotColor: 'var(--color-destructive)',
    },
    {
      value: 'profit' as const,
      label: t('cashflows.typeProfit'),
      dotColor: 'var(--color-success)',
    },
    {
      value: 'cost' as const,
      label: t('cashflows.typeCost'),
      dotColor: 'var(--color-destructive)',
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
          placeholder={t('cashflows.searchPlaceholder')}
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

      <Segmented<CashflowFilter>
        className="ds-segmented--fill"
        value={filter}
        onChange={onFilterChange}
        options={typeOptions}
        aria-label={t('cashflows.filterByType')}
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
