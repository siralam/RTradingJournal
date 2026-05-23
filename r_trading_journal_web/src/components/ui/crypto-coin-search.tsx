import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Button } from './button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from './command';
import { useCoins } from '../../hooks';
import { CoinListEntry } from '../../utils/marketData';

interface CryptoCoinSearchProps {
  onSelect: (coin: CoinListEntry) => void;
  value?: string; // Display string shown in trigger, e.g. "BTC (Bitcoin)"
  disabled?: boolean;
}

const DEFAULT_RESULT_LIMIT = 100;
const SEARCH_RESULT_LIMIT = 500;

/**
 * Searchable dropdown for selecting an internal crypto asset.
 * Loads the full coin list once (cached 7 days by react-query) and filters client-side.
 * Each item displays as "BTC (Bitcoin)" and can be searched by symbol or name.
 */
export function CryptoCoinSearch({
  onSelect,
  value,
  disabled,
}: CryptoCoinSearchProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const { data: coins = [], isLoading } = useCoins();

  const filtered = useMemo(() => {
    if (!query.trim()) return coins.slice(0, DEFAULT_RESULT_LIMIT);

    const q = query.toLowerCase();
    const exactSymbol: CoinListEntry[] = [];
    const symbolStarts: CoinListEntry[] = [];
    const nameStarts: CoinListEntry[] = [];
    const nameContains: CoinListEntry[] = [];

    for (const coin of coins) {
      const sym = coin.symbol.toLowerCase();
      const name = coin.name.toLowerCase();

      if (sym === q) exactSymbol.push(coin);
      else if (sym.startsWith(q)) symbolStarts.push(coin);
      else if (name.startsWith(q)) nameStarts.push(coin);
      else if (name.includes(q)) nameContains.push(coin);

      if (
        exactSymbol.length +
          symbolStarts.length +
          nameStarts.length +
          nameContains.length >=
        SEARCH_RESULT_LIMIT
      )
        break;
    }

    return [
      ...exactSymbol,
      ...symbolStarts,
      ...nameStarts,
      ...nameContains,
    ].slice(0, SEARCH_RESULT_LIMIT);
  }, [coins, query]);

  const handleSelect = (coin: CoinListEntry) => {
    onSelect(coin);
    setOpen(false);
    setQuery('');
  };

  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal bg-surface"
        >
          <span className={value ? '' : 'text-muted-foreground'}>
            {value || t('positions.selectCoin')}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] max-h-[var(--radix-popover-content-available-height)] p-0"
        align="start"
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('positions.searchCoins')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList
            className="max-h-[min(18rem,var(--radix-popover-content-available-height))] overflow-y-scroll overscroll-contain"
            onWheelCapture={(event) => event.stopPropagation()}
            onTouchMoveCapture={(event) => event.stopPropagation()}
          >
            {isLoading ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {t('common.loading')}
              </div>
            ) : filtered.length === 0 ? (
              <CommandEmpty>{t('positions.coinNotFound')}</CommandEmpty>
            ) : (
              filtered.map((coin) => (
                <CommandItem
                  key={coin.id}
                  value={coin.id}
                  onSelect={() => handleSelect(coin)}
                >
                  {coin.symbol} ({coin.name})
                </CommandItem>
              ))
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
