import { useTranslation } from 'react-i18next';
import { Search, X } from 'lucide-react';
import { Input } from '../ds-primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ds-primitives/select';
import { CURRENCY_CODES } from '../ds-primitives/currency-select';
import { DateRangeFilter, type DateRangeValue } from '../ds';

/** Sentinel for "no currency restriction" (kept out of the wire — see manager). */
export const ALL_CURRENCIES = 'all';

interface FXConversionsToolbarProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  /** Flush the debounced search immediately (Enter / mobile "search" key). */
  onSearchEnter: () => void;
  onClearSearch: () => void;
  /** `'all'` (= `ALL_CURRENCIES`) or one of `CURRENCY_CODES`. */
  currency: string;
  onCurrencyChange: (currency: string) => void;
  range: DateRangeValue;
  onRangeChange: (range: DateRangeValue) => void;
}

/**
 * FX-conversions list toolbar: search · currency filter (dropdown) · date-range
 * filter. Mirrors the Cashflows toolbar so the two list pages feel like one
 * product. The one divergence: cashflows filter by a fixed set of TYPES (a
 * segmented control), but FX conversions have no type — they filter by CURRENCY
 * (a row matches when the chosen code is its from OR to leg), an open-ended-ish
 * set best served by a dropdown rather than chips.
 */
export function FXConversionsToolbar({
  searchInput,
  onSearchInputChange,
  onSearchEnter,
  onClearSearch,
  currency,
  onCurrencyChange,
  range,
  onRangeChange,
}: FXConversionsToolbarProps) {
  const { t } = useTranslation();

  return (
    // Mobile: stack search → currency → date range, each full-width.
    // Desktop (md+): one wrapping row with the date range pushed to the right.
    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
      <div className="relative min-w-[220px] flex-1">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
        <Input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          placeholder={t('fxConversions.searchPlaceholder')}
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

      <Select value={currency} onValueChange={onCurrencyChange}>
        <SelectTrigger
          className="w-full md:w-[190px]"
          aria-label={t('fxConversions.filterByCurrency')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_CURRENCIES}>
            {t('fxConversions.allCurrencies')}
          </SelectItem>
          {CURRENCY_CODES.map((code) => (
            <SelectItem key={code} value={code}>
              {code} - {t(`currencies.${code}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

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
