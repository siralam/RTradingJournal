import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown } from 'lucide-react';
import { getTimeZones, type TimeZone } from '@vvo/tzdb';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Button } from './button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from './command';

// Pre-load once at module level — getTimeZones() is pure and stable within a
// session.  The list itself never changes; only the UTC offset can drift across
// DST boundaries, so we recompute offsets live via Intl (see formatLiveOffset).
const ALL_ZONES: TimeZone[] = getTimeZones();

/**
 * Returns the current UTC offset for an IANA zone in ±HH:MM form by asking
 * the runtime's own time-zone database.  Always reflects the current DST
 * state — safe even if the tab lives across a DST boundary.
 */
function formatLiveOffset(zoneName: string): string {
  try {
    // 'shortOffset' gives "GMT+8", "GMT-5:30", "GMT" (no offset).
    const parts = new Intl.DateTimeFormat('en', {
      timeZoneName: 'shortOffset',
      timeZone: zoneName,
    }).formatToParts(new Date());
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
    // U+2212 (−) is the Unicode minus sign emitted by some ICU builds.
    const match = raw.match(/^GMT([+\-−])(\d+)(?::(\d+))?$/);
    if (!match) return '+00:00'; // "GMT" → UTC
    const h = match[2].padStart(2, '0');
    const m = (match[3] ?? '00').padStart(2, '0');
    return `${match[1]}${h}:${m}`;
  } catch {
    return '+00:00';
  }
}

function buildLabel(zone: TimeZone, localisedCountry: string): string {
  const city = zone.mainCities[0] ?? '';
  const offset = formatLiveOffset(zone.name);
  // Suppress the city segment when it duplicates the country label (e.g.
  // "Hong Kong — Hong Kong" → "Hong Kong (UTC+08:00)").
  const showCity =
    city && city.toLowerCase() !== localisedCountry.toLowerCase();
  return `${localisedCountry}${showCity ? ` — ${city}` : ''} (UTC${offset})`;
}

function buildHaystack(zone: TimeZone, localisedCountry: string): string {
  return [
    zone.name.toLowerCase(),
    zone.countryCode.toLowerCase(),
    zone.countryName.toLowerCase(),
    localisedCountry.toLowerCase(),
    ...zone.mainCities.map((c) => c.toLowerCase()),
    (zone.alternativeName ?? '').toLowerCase(),
  ].join(' ');
}

// @vvo/tzdb contains ~315 zones — small enough to render all without a
// default limit. A cap still applies during active search to avoid re-ranking
// an already-exhaustive 315-entry list on every keystroke.
const SEARCH_LIMIT = 315;

interface EnrichedZone {
  zone: TimeZone;
  /** Localised country name — recomputed only when locale changes. */
  localisedCountry: string;
  /** Search haystack — locale-dependent, memoised with localisedCountry. */
  haystack: string;
}

export interface TimezoneComboboxProps {
  /** Currently selected IANA timezone ID, or null when nothing is selected. */
  value: string | null;
  onChange: (tz: string) => void;
  disabled?: boolean;
  /** HTML id forwarded to the trigger button so a <label htmlFor> can target it. */
  id?: string;
}

/**
 * Searchable timezone picker backed by @vvo/tzdb.
 *
 * Search matches across: IANA ID, ISO country code (e.g. "HK"), English
 * country name, localised country name, English city names, and the zone's
 * alternative name (e.g. "Hong Kong Time"). Country names are localised via
 * Intl.DisplayNames — no i18n dictionary entries required.
 *
 * UTC offsets are computed live via Intl.DateTimeFormat so DST changes are
 * always reflected correctly even if the tab has been open for months.
 */
export function TimezoneCombobox({
  value,
  onChange,
  disabled,
  id,
}: TimezoneComboboxProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const locale = i18n.language || 'en';

  // Rebuild haystack + localised country only when locale changes.
  // A Map<name, EnrichedZone> is included for O(1) selected-label lookup.
  const { enriched, zoneByName } = useMemo(() => {
    let displayNames: Intl.DisplayNames | null = null;
    try {
      displayNames = new Intl.DisplayNames([locale, 'en'], { type: 'region' });
    } catch {
      // Fall through — will use zone.countryName as fallback below.
    }

    const list: EnrichedZone[] = ALL_ZONES.map((z) => {
      let localisedCountry = z.countryName;
      try {
        localisedCountry = displayNames?.of(z.countryCode) ?? z.countryName;
      } catch {
        // countryCode that Intl doesn't recognise — keep English fallback.
      }
      return {
        zone: z,
        localisedCountry,
        haystack: buildHaystack(z, localisedCountry),
      };
    });

    const map = new Map<string, EnrichedZone>(
      list.map((e) => [e.zone.name, e]),
    );
    return { enriched: list, zoneByName: map };
  }, [locale]);

  const filtered = useMemo<EnrichedZone[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return enriched;

    const exact: EnrichedZone[] = [];
    const wordStarts: EnrichedZone[] = [];
    const contains: EnrichedZone[] = [];

    // Iterate all zones so priority ordering is always correct regardless of
    // list size — at 315 entries the full scan is negligible.
    for (const item of enriched) {
      const { zone, haystack } = item;
      if (
        zone.countryCode.toLowerCase() === q ||
        zone.name.toLowerCase() === q
      ) {
        exact.push(item);
      } else if (haystack.split(' ').some((w) => w.startsWith(q))) {
        wordStarts.push(item);
      } else if (haystack.includes(q)) {
        contains.push(item);
      }
    }

    return [...exact, ...wordStarts, ...contains].slice(0, SEARCH_LIMIT);
  }, [enriched, query]);

  // Labels are computed at render time so the UTC offset reflects the current
  // DST state (formatLiveOffset calls Intl fresh on each invocation).
  const selectedItem = value ? zoneByName.get(value) : null;
  const selectedLabel = selectedItem
    ? buildLabel(selectedItem.zone, selectedItem.localisedCountry)
    : null;

  const handleSelect = (tz: string) => {
    onChange(tz);
    setOpen(false);
    setQuery('');
  };

  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          role="combobox"
          id={id}
          aria-expanded={open}
          disabled={disabled}
          className="w-full justify-between font-normal bg-surface"
        >
          <span className={selectedLabel ? '' : 'text-fg-muted'}>
            {selectedLabel ?? t('timezoneCombobox.placeholder')}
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
            placeholder={t('timezoneCombobox.searchPlaceholder')}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList
            className="max-h-[min(18rem,var(--radix-popover-content-available-height))] overflow-y-scroll overscroll-contain"
            // Prevent the parent (dialog/page) from capturing wheel and touch
            // events while the user scrolls the list — same guard as CryptoCoinSearch.
            onWheelCapture={(e) => e.stopPropagation()}
            onTouchMoveCapture={(e) => e.stopPropagation()}
          >
            {filtered.length === 0 ? (
              <CommandEmpty>{t('timezoneCombobox.empty')}</CommandEmpty>
            ) : (
              filtered.map((item) => (
                <CommandItem
                  key={item.zone.name}
                  value={item.zone.name}
                  onSelect={() => handleSelect(item.zone.name)}
                >
                  {buildLabel(item.zone, item.localisedCountry)}
                </CommandItem>
              ))
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
